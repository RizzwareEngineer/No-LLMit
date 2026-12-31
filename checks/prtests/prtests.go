package prtests

import (
	"os/exec"
	"path"
	"regexp"
	"strings"
)

type Test struct{ File, Name string }

var Files = []string{":/*_test.go", ":/*test_*.py", ":/*.test.ts", ":/*.test.tsx", ":/*.spec.ts", ":/*.test.mjs"}

var declaration = map[string]*regexp.Regexp{
	".go": regexp.MustCompile(`^func ((?:Test|Fuzz|Example)\w*)\((?:\w+ \*testing\.[TF])?\)`),
	".py": regexp.MustCompile(`^(?:async )?def (test_\w*)\(`),
	".ts": regexp.MustCompile("^\\s*(?:it|test)(?:\\.each\\(.*\\))?\\(\\s*(?:'((?:[^'\\\\]|\\\\.)*)'|\"((?:[^\"\\\\]|\\\\.)*)\"|`([^`]*)`)"),
}

func Changed(repo, base, head string) (added, removed []Test, err error) {
	args := []string{"-C", repo, "-c", "core.quotePath=false", "diff", "-U0", "--text", "--no-renames", "--no-color", "--no-ext-diff", "--merge-base", base, head, "--"}
	diff, err := exec.Command("git", append(args, Files...)...).Output()
	if err != nil {
		return nil, nil, err
	}
	added, removed = compare(string(diff))
	return added, removed, nil
}

func compare(diff string) (added, removed []Test) {
	file := ""
	for _, line := range strings.Split(diff, "\n") {
		if header, ok := strings.CutPrefix(line, "diff --git a/"); ok {
			file = header[:(len(header)-len(" b/"))/2]
			continue
		}
		if line == "" || strings.HasPrefix(line, "--- a/") || strings.HasPrefix(line, "+++ b/") {
			continue
		}
		name := nameIn(file, line[1:])
		if name == "" {
			continue
		}
		switch line[0] {
		case '+':
			added = append(added, Test{file, name})
		case '-':
			removed = append(removed, Test{file, name})
		}
	}
	return without(added, removed), without(removed, added)
}

func nameIn(file, line string) string {
	kind := path.Ext(file)
	if kind == ".tsx" || kind == ".mjs" {
		kind = ".ts"
	}
	if match := declaration[kind].FindStringSubmatch(line); match != nil {
		return strings.Join(match[1:], "")
	}
	return ""
}

func without(tests, others []Test) (left []Test) {
	count := map[string]int{}
	for _, other := range others {
		count[other.Name]++
	}
	for _, test := range tests {
		if count[test.Name] > 0 {
			count[test.Name]--
			continue
		}
		left = append(left, test)
	}
	return left
}
