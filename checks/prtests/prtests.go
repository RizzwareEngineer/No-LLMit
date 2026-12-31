package prtests

import (
	"fmt"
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
	".ts": regexp.MustCompile("^\\s*(?:(?:it|test)(?:\\.each(?:<.*>)?\\(.*\\))?|\\]\\))\\(\\s*(?:'((?:[^'\\\\]|\\\\.)*)'|\"((?:[^\"\\\\]|\\\\.)*)\"|`([^`]*)`)"),
}

func Changed(repo, base, head string) (added, removed []Test, err error) {
	args := []string{"-C", repo, "-c", "core.quotePath=false", "diff", "-U1000000", "--text", "--no-renames", "--no-color", "--no-ext-diff", "--merge-base", base, head, "--"}
	diff, err := exec.Command("git", append(args, Files...)...).Output()
	if err != nil {
		return nil, nil, err
	}
	return compare(string(diff))
}

func compare(diff string) (added, removed []Test, err error) {
	file := ""
	lines := strings.Split(diff, "\n")
	for i, line := range lines {
		switch {
		case strings.HasPrefix(line, "diff --git "):
			header, ok := strings.CutPrefix(line, "diff --git a/")
			if !ok {
				return nil, nil, fmt.Errorf("a test file has a quote, a backslash or a control character in its name: %s", line)
			}
			file = header[:(len(header)-len(" b/"))/2]
		case line == "" || strings.HasPrefix(line, "--- a/") || strings.HasPrefix(line, "+++ b/"):
		case onlyRenamed(file, lines[i:]):
			lines[i+1] = ""
		case line[0] == '+' && nameIn(file, line[1:]) != "":
			added = append(added, Test{file, nameIn(file, line[1:])})
		case line[0] == '-' && nameIn(file, line[1:]) != "":
			removed = append(removed, Test{file, nameIn(file, line[1:])})
		}
	}
	return without(added, removed), without(removed, added), nil
}

func onlyRenamed(file string, lines []string) bool {
	if lines[0][0] != '-' || !strings.HasPrefix(lines[1], "+") {
		return false
	}
	before, after := lines[0][1:], lines[1][1:]
	old, now := nameIn(file, before), nameIn(file, after)
	if old == "" || now == "" || strings.Replace(before, old, now, 1) != after {
		return false
	}
	for _, line := range lines[2:] {
		if line == "" || strings.HasPrefix(line, "diff --git ") || nameIn(file, line[1:]) != "" {
			return true
		}
		if line[0] != ' ' && line != "+" {
			return false
		}
	}
	return true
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
