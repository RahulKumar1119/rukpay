// Package repocheck holds tests that read the repository as text: every Go file of
// the backend for a SQLite import, and the deployment files under infra/ against
// the code. It has no other code, so nothing imports it and it can never be a
// dependency of the service.
package repocheck

import (
	"go/parser"
	"go/token"
	"io/fs"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"

	// The blank import makes this package define the -rapid.checks flag. The
	// checkpoints run `go test ./... -rapid.checks=1000`, and a package whose test
	// binary does not define the flag would fail with "flag provided but not
	// defined".
	_ "pgregory.net/rapid"
)

// backendRoot is the module root, two directories above this package.
const backendRoot = "../.."

// sqliteBan names what no file may import and no module file may mention: any
// path that holds "sqlite", in any letter case, which covers modernc.org/sqlite,
// github.com/mattn/go-sqlite3, gorm.io/driver/sqlite and the like. The stack is
// DynamoDB and an in-memory store only (Requirements 24.7 and 27.12).
const sqliteBan = "sqlite"

// skippedDir reports whether the walk leaves a directory out. Hidden folders,
// vendored code and `testdata` (where rapid keeps failing inputs and where test
// fixtures may hold anything) are not packages of the module.
func skippedDir(name string) bool {
	return strings.HasPrefix(name, ".") || name == "vendor" || name == "testdata" || name == "node_modules"
}

// goDirectories returns every directory under root that must hold a Go file: the
// directories with no subdirectory of their own that the walk would visit. A
// directory such as `internal`, which holds only packages, is not one of them.
func goDirectories(tb testing.TB, root string) []string {
	tb.Helper()
	hasChildren := map[string]bool{}
	var dirs []string
	err := filepath.WalkDir(root, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if !d.IsDir() {
			return nil
		}
		if path != root && skippedDir(d.Name()) {
			return filepath.SkipDir
		}
		dirs = append(dirs, path)
		if path != root {
			hasChildren[filepath.Dir(path)] = true
		}
		return nil
	})
	if err != nil {
		tb.Fatalf("walk %s: %v", root, err)
	}
	var leaves []string
	for _, dir := range dirs {
		if !hasChildren[dir] {
			leaves = append(leaves, dir)
		}
	}
	return leaves
}

// goFiles returns the Go files of dir that are not inside a subdirectory, test
// files included.
func goFiles(tb testing.TB, dir string) []string {
	tb.Helper()
	files, err := filepath.Glob(filepath.Join(dir, "*.go"))
	if err != nil {
		tb.Fatalf("glob %s: %v", dir, err)
	}
	return files
}

// importsBanned returns one message for each import of a Go file under root, test
// files and build-tagged files included, that is a SQLite package. A directory
// that holds no Go file is a message too, because a check that reads nothing
// passes without checking anything.
func importsBanned(tb testing.TB, root string) []string {
	tb.Helper()
	var problems []string
	checked := 0
	for _, dir := range goDirectories(tb, root) {
		files := goFiles(tb, dir)
		if len(files) == 0 {
			problems = append(problems, dir+": no Go file, so its imports were not checked")
			continue
		}
		fset := token.NewFileSet()
		for _, file := range files {
			f, err := parser.ParseFile(fset, file, nil, parser.ImportsOnly)
			if err != nil {
				tb.Fatalf("parse %s: %v", file, err)
			}
			checked++
			for _, spec := range f.Imports {
				path, err := strconv.Unquote(spec.Path.Value)
				if err != nil {
					tb.Fatalf("%s: bad import path %s: %v", file, spec.Path.Value, err)
				}
				if strings.Contains(strings.ToLower(path), sqliteBan) {
					problems = append(problems, file+" imports "+path+", a SQLite package")
				}
			}
		}
	}
	if checked == 0 {
		problems = append(problems, root+": no Go file was read at all")
	}
	return problems
}

// moduleFilesMentioning returns the module files, go.mod and go.sum, whose text
// holds the banned word in any letter case.
func moduleFilesMentioning(tb testing.TB, root string) []string {
	tb.Helper()
	var found []string
	for _, name := range []string{"go.mod", "go.sum"} {
		data, err := os.ReadFile(filepath.Join(root, name))
		if err != nil {
			tb.Fatalf("read %s: %v", name, err)
		}
		if strings.Contains(strings.ToLower(string(data)), sqliteBan) {
			found = append(found, name)
		}
	}
	return found
}

// Requirement 24.7 and 27.12: no Go file of the backend, a test file included,
// imports a SQLite package, and neither go.mod nor go.sum mentions one. Every
// package directory is read, so a package added later is covered without a change
// to this test.
func TestNoGoFileOfTheBackendImportsSQLite(t *testing.T) {
	for _, problem := range importsBanned(t, backendRoot) {
		t.Error(problem)
	}
	for _, name := range moduleFilesMentioning(t, backendRoot) {
		t.Errorf("%s mentions SQLite", name)
	}
}

// The walk reaches the packages that exist now, so the check above is not empty.
func TestTheWalkCoversEveryPackageDirectory(t *testing.T) {
	covered := map[string]bool{}
	for _, dir := range goDirectories(t, backendRoot) {
		covered[filepath.ToSlash(dir)] = true
	}
	for _, want := range []string{
		"../../cmd/lambda", "../../cmd/server",
		"../../internal/beneficiary", "../../internal/guardian", "../../internal/httpapi",
		"../../internal/redact", "../../internal/repocheck", "../../internal/risk",
		"../../internal/store", "../../internal/vault",
	} {
		if !covered[want] {
			t.Errorf("the walk does not cover %s", want)
		}
	}
	// A directory that only holds packages is not asked for a Go file.
	if covered["../../internal"] || covered["../../cmd"] {
		t.Errorf("a directory that holds only packages was counted as a package")
	}
	// The module's tools.go is read too, although a build tag keeps it out of the build.
	if len(goFiles(t, "../..")) == 0 {
		t.Errorf("the files at the module root were not found")
	}
}

// The check itself works: it names a SQLite import in a file or in a test file, in
// any letter case, accepts a clean tree, and names a directory with no Go file.
func TestTheCheckCatchesWhatItShouldCatch(t *testing.T) {
	write := func(root, rel, body string) {
		t.Helper()
		path := filepath.Join(root, rel)
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatalf("mkdir: %v", err)
		}
		if err := os.WriteFile(path, []byte(body), 0o600); err != nil {
			t.Fatalf("write: %v", err)
		}
	}
	file := func(imports ...string) string {
		out := "package p\n\nimport (\n"
		for _, path := range imports {
			out += "\t_ \"" + path + "\"\n"
		}
		return out + ")\n"
	}

	clean := t.TempDir()
	write(clean, "internal/a/a.go", file("fmt", "github.com/aws/aws-sdk-go-v2/service/dynamodb"))
	write(clean, "internal/a/a_test.go", file("testing"))
	write(clean, "cmd/b/main.go", file("os"))
	if got := importsBanned(t, clean); len(got) != 0 {
		t.Errorf("a clean tree gave %v", got)
	}

	for _, path := range []string{
		"modernc.org/sqlite", "github.com/mattn/go-sqlite3", "gorm.io/driver/sqlite", "github.com/x/SQLite3", "example.com/SqLiTe",
	} {
		for _, name := range []string{"a.go", "a_test.go"} {
			bad := t.TempDir()
			write(bad, "internal/a/"+name, file("fmt", path))
			got := importsBanned(t, bad)
			if len(got) != 1 || !strings.Contains(got[0], path) {
				t.Errorf("%s in %s gave %v, want one message that names it", path, name, got)
			}
		}
	}

	// A build-tagged file is read too.
	tagged := t.TempDir()
	write(tagged, "internal/a/tools.go", "//go:build tools\n\n"+file("modernc.org/sqlite"))
	if got := importsBanned(t, tagged); len(got) != 1 {
		t.Errorf("a build-tagged file gave %v, want one message", got)
	}

	// A directory with no Go file is a failure, and so is a tree with none at all.
	empty := t.TempDir()
	write(empty, "internal/a/a.go", file("fmt"))
	write(empty, "internal/b/notes.txt", "no Go here")
	if got := importsBanned(t, empty); len(got) != 1 || !strings.Contains(got[0], "no Go file") {
		t.Errorf("a directory with no Go file gave %v", got)
	}
	none := t.TempDir()
	if got := importsBanned(t, none); len(got) == 0 {
		t.Errorf("a tree with no Go file passed")
	}

	// Hidden folders and testdata are not packages.
	skipped := t.TempDir()
	write(skipped, "internal/a/a.go", file("fmt"))
	write(skipped, "internal/a/testdata/x.go", file("modernc.org/sqlite"))
	write(skipped, ".hidden/y.go", file("modernc.org/sqlite"))
	if got := importsBanned(t, skipped); len(got) != 0 {
		t.Errorf("testdata or a hidden folder was read: %v", got)
	}

	// go.mod and go.sum are read in any letter case.
	mod := t.TempDir()
	write(mod, "go.mod", "module x\n\nrequire modernc.org/SQLite v1.0.0\n")
	write(mod, "go.sum", "")
	if got := moduleFilesMentioning(t, mod); len(got) != 1 || got[0] != "go.mod" {
		t.Errorf("module files naming SQLite = %v, want go.mod", got)
	}
}
