package risk

// withCodes returns a copy of list with the Code of each Contribution filled in
// by the rule of codes.go. The older tests compare whole Contributions, and they
// are about points, sentences and order, so they build what they expect with the
// code attached. The codes themselves are pinned by name in codes_test.go.
func withCodes(list []Contribution) []Contribution {
	if list == nil {
		return nil
	}
	out := make([]Contribution, len(list))
	for i, c := range list {
		c.Code = codeFor(c)
		out[i] = c
	}
	return out
}
