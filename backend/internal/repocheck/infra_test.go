package repocheck

import (
	"encoding/json"
	"go/ast"
	"go/parser"
	"go/token"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"testing"
)

// The deployment files are read as text, so no YAML library is needed. The tests
// tie them to the code: the IAM policy must allow exactly the DynamoDB calls the
// store makes, because a missing one fails only on AWS (the history and recipient
// routes need Query and DeleteItem), and an extra one is more access than needed.

const repoRoot = "../../.."

// readRepoFile returns the text of a file under the repository root.
func readRepoFile(tb testing.TB, rel string) string {
	tb.Helper()
	data, err := os.ReadFile(filepath.Join(repoRoot, rel))
	if err != nil {
		tb.Fatalf("read %s: %v", rel, err)
	}
	return string(data)
}

// withoutComments drops the lines of a YAML or shell file that start with "#", so
// a sentence in a comment cannot satisfy or break a check.
func withoutComments(text string) string {
	var kept []string
	for _, line := range strings.Split(text, "\n") {
		if strings.HasPrefix(strings.TrimSpace(line), "#") {
			continue
		}
		kept = append(kept, line)
	}
	return strings.Join(kept, "\n")
}

// storeClientMethods returns the methods of the DynamoDBClient interface that the
// store calls, sorted.
func storeClientMethods(tb testing.TB) []string {
	tb.Helper()
	path := filepath.Join(backendRoot, "internal/store/dynamodb.go")
	f, err := parser.ParseFile(token.NewFileSet(), path, nil, 0)
	if err != nil {
		tb.Fatalf("parse %s: %v", path, err)
	}
	var methods []string
	ast.Inspect(f, func(n ast.Node) bool {
		spec, ok := n.(*ast.TypeSpec)
		if !ok || spec.Name.Name != "DynamoDBClient" {
			return true
		}
		iface, ok := spec.Type.(*ast.InterfaceType)
		if !ok {
			tb.Fatalf("DynamoDBClient is not an interface")
		}
		for _, m := range iface.Methods.List {
			for _, name := range m.Names {
				methods = append(methods, name.Name)
			}
		}
		return false
	})
	if len(methods) == 0 {
		tb.Fatalf("found no DynamoDBClient methods in %s, so the IAM check would be empty", path)
	}
	sort.Strings(methods)
	return methods
}

// The Lambda role allows exactly the DynamoDB calls that DynamoDBClient makes, and
// no others.
func TestTemplateAllowsExactlyTheDynamoDBCallsTheStoreMakes(t *testing.T) {
	template := withoutComments(readRepoFile(t, "infra/template.yaml"))
	found := map[string]bool{}
	for _, m := range regexp.MustCompile(`dynamodb:(\w+)`).FindAllStringSubmatch(template, -1) {
		found[m[1]] = true
	}
	var got []string
	for action := range found {
		got = append(got, action)
	}
	sort.Strings(got)
	want := storeClientMethods(t)
	if strings.Join(got, ",") != strings.Join(want, ",") {
		t.Errorf("the template allows DynamoDB actions %v, the store calls %v", got, want)
	}
	if strings.Contains(template, "dynamodb:*") {
		t.Errorf("the template allows every DynamoDB action")
	}
}

// The function is the one the entry point and the README describe: a public URL,
// ARM64, the custom runtime, no CORS block, and the five settings the app reads.
func TestTemplateDescribesTheFunctionTheCodeExpects(t *testing.T) {
	template := withoutComments(readRepoFile(t, "infra/template.yaml"))
	for _, want := range []string{
		"Runtime: provided.al2023", "Architectures: [arm64]", "Handler: bootstrap",
		"AuthType: NONE", "STORAGE_DRIVER: dynamodb",
		"DYNAMODB_TABLE_NAME:", "HMAC_SECRET_KEY:", "ALLOWED_ORIGIN:", "DEMO_MODE:",
	} {
		if !strings.Contains(template, want) {
			t.Errorf("the template has no %q", want)
		}
	}
	// The application sets the CORS headers itself, so the URL must not add a second set.
	if regexp.MustCompile(`(?m)^\s*Cors:`).MatchString(template) {
		t.Errorf("the template sets CORS on the Function URL, which would duplicate the application's headers")
	}
	// Every setting the template makes is one the code reads.
	source := readRepoFile(t, "backend/internal/httpapi/config.go") + readRepoFile(t, "backend/internal/store/factory.go")
	for _, name := range []string{"STORAGE_DRIVER", "DYNAMODB_TABLE_NAME", "HMAC_SECRET_KEY", "ALLOWED_ORIGIN", "DEMO_MODE"} {
		if !strings.Contains(source, `"`+name+`"`) {
			t.Errorf("the template sets %s, which no Go file reads", name)
		}
	}
}

// The table in the template is the table in infra/dynamodb-table.json.
func TestTemplateTableMatchesTheStandaloneTable(t *testing.T) {
	var standalone struct {
		Resources map[string]struct {
			Properties struct {
				BillingMode string
				KeySchema   []struct{ AttributeName, KeyType string }
				TimeToLive  struct {
					AttributeName string
					Enabled       bool
				} `json:"TimeToLiveSpecification"`
			}
		}
	}
	if err := json.Unmarshal([]byte(readRepoFile(t, "infra/dynamodb-table.json")), &standalone); err != nil {
		t.Fatalf("parse dynamodb-table.json: %v", err)
	}
	table, ok := standalone.Resources["RukPayVaults"]
	if !ok {
		t.Fatalf("dynamodb-table.json has no RukPayVaults table")
	}
	template := withoutComments(readRepoFile(t, "infra/template.yaml"))
	checks := []string{
		"BillingMode: " + table.Properties.BillingMode,
		"AttributeName: " + table.Properties.TimeToLive.AttributeName,
		"Enabled: true",
		"Default: RukPayVaults",
	}
	for _, key := range table.Properties.KeySchema {
		checks = append(checks, "AttributeName: "+key.AttributeName+"\n          KeyType: "+key.KeyType)
	}
	for _, want := range checks {
		if !strings.Contains(template, want) {
			t.Errorf("the template does not match dynamodb-table.json: no %q", want)
		}
	}
	if !table.Properties.TimeToLive.Enabled {
		t.Errorf("dynamodb-table.json does not turn TTL on")
	}
}

// The deploy script builds what the template expects.
func TestDeployScriptBuildsTheLambdaTheTemplateNames(t *testing.T) {
	script := withoutComments(readRepoFile(t, "infra/deploy.sh"))
	for _, want := range []string{"GOARCH=arm64", "GOOS=linux", "lambda.norpc", "./cmd/lambda", "function.zip", "bootstrap"} {
		if !strings.Contains(script, want) {
			t.Errorf("deploy.sh has no %q", want)
		}
	}
	if !strings.Contains(withoutComments(readRepoFile(t, "infra/template.yaml")), "CodeUri: build/function.zip") {
		t.Errorf("the template does not read the zip that deploy.sh writes")
	}
	if ignore := readRepoFile(t, "infra/.gitignore"); !strings.Contains(ignore, "build/") {
		t.Errorf("infra/.gitignore does not ignore the build folder")
	}
}

// The deploy script is pinned to ap-south-1 and publishes the front end to Amplify.
func TestDeployScriptUsesMumbaiAndAmplify(t *testing.T) {
	script := withoutComments(readRepoFile(t, "infra/deploy.sh"))
	if !strings.Contains(script, `REGION="ap-south-1"`) {
		t.Errorf("deploy.sh does not fix the region at ap-south-1")
	}
	// The region is no longer read from the environment as a default.
	if strings.Contains(script, "REGION=\"${AWS_REGION") {
		t.Errorf("deploy.sh lets AWS_REGION choose the region")
	}
	for _, want := range []string{
		"aws amplify create-app", "aws amplify create-branch", "aws amplify create-deployment",
		"aws amplify start-deployment", "VITE_API_BASE_URL", "aws amplify delete-app",
	} {
		if !strings.Contains(script, want) {
			t.Errorf("deploy.sh has no %q", want)
		}
	}
}
