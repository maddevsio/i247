package publication

import (
	"bytes"
	"encoding/json"
	"fmt"
	"regexp"
	"strings"

	"github.com/maddevsio/i247/internal/fault"
)

const MetadataStart = "<!-- project-24-7:metadata:start -->"
const MetadataEnd = "<!-- project-24-7:metadata:end -->"
const BodyByteLimit = 65536
const DefaultMetadataBudget = 60000

var fenceLine = regexp.MustCompile("^ {0,3}(`{3,}|~{3,})(.*)$")
var metadataJSON = regexp.MustCompile("(?s)```json\\n(.*?)\\n```")

type section struct {
	start, end int
	content    string
}

func managedSection(body string) (*section, error) {
	var markers []int
	offset, width := 0, 0
	var character byte
	lines := strings.Split(body, "\n")
	for _, line := range lines {
		delimiter := fenceLine.FindStringSubmatch(line)
		code := width > 0 || delimiter != nil
		if width > 0 {
			if delimiter != nil && delimiter[1][0] == character && len(delimiter[1]) >= width && strings.TrimSpace(delimiter[2]) == "" {
				width = 0
			}
		} else if delimiter != nil {
			width = len(delimiter[1])
			character = delimiter[1][0]
		}
		if !code && (strings.TrimSpace(line) == MetadataStart || strings.TrimSpace(line) == MetadataEnd) {
			markers = append(markers, offset)
		}
		offset += len(line) + 1
	}
	if len(markers) == 0 {
		return nil, nil
	}
	if len(markers) != 2 {
		return nil, fmt.Errorf("Malformed or duplicate managed metadata markers")
	}
	first := strings.SplitN(body[markers[0]:], "\n", 2)[0]
	last := strings.SplitN(body[markers[1]:], "\n", 2)[0]
	if strings.TrimSpace(first) != MetadataStart || strings.TrimSpace(last) != MetadataEnd {
		return nil, fmt.Errorf("Malformed or duplicate managed metadata markers")
	}
	return &section{markers[0], markers[1] + len(last), body[markers[0]+len(first) : markers[1]]}, nil
}

// ReadBodyState locates structural metadata outside code fences. Domain schemas
// and requirements extraction are validated by the consuming task/PR slice.
func ReadBodyState(body, issue string) (Record, error) {
	located, err := managedSection(body)
	if err != nil || located == nil {
		return nil, err
	}
	if len(located.content) > BodyByteLimit {
		return nil, fault.Refusal{Reason: "Production metadata exceeds 65536-byte cap"}
	}
	match := metadataJSON.FindStringSubmatch(located.content)
	if match == nil {
		return nil, fmt.Errorf("Missing production metadata JSON")
	}
	var state Record
	if err := json.Unmarshal([]byte(match[1]), &state); err != nil {
		return nil, err
	}
	if text(state["issue"]) != issue && !creatingIssue(state, issue) {
		return nil, fmt.Errorf("Production metadata names a different issue")
	}
	return state, nil
}

func creatingIssue(state Record, issue string) bool {
	index := strings.LastIndex(issue, "/")
	if index < 0 || state["issue"] != issue[:index]+"/0" {
		return false
	}
	for _, item := range entries(state["requests"]) {
		command := object(object(item)["command"])
		if command["verb"] == "task-new" && integer(command["issue"]) == 0 && command["finishedAt"] == nil {
			return true
		}
	}
	return false
}

// EncodeJSON emits JSON without HTML escaping, matching GitHub BODY payloads.
func EncodeJSON(value any) ([]byte, error) {
	var buffer bytes.Buffer
	encoder := json.NewEncoder(&buffer)
	encoder.SetEscapeHTML(false)
	if err := encoder.Encode(value); err != nil {
		return nil, err
	}
	return bytes.TrimSuffix(buffer.Bytes(), []byte("\n")), nil
}

// ReplaceBodyState preserves surrounding prose and refuses newer schema writes.
// Prune is the owning history policy: return true after removing one eligible
// entry, false if all remaining history is protected. It may also return a
// policy refusal. No publication helper invents evidence retention rules.
func ReplaceBodyState(body string, state Record, budget int, prune func(Record) (bool, error)) (string, error) {
	original, err := ReadBodyState(body, text(state["issue"]))
	if err != nil {
		return "", err
	}
	if integer(state["schemaVersion"]) > 1 || integer(original["schemaVersion"]) > 1 {
		return "", fault.Refusal{Reason: "metadata written by a newer factory; update the runtime"}
	}
	located, _ := managedSection(body)
	CompactCommands(state)
	for {
		result, err := renderBody(body, state, located)
		if err != nil {
			return "", err
		}
		if len(result) <= budget && len(result) <= BodyByteLimit {
			return result, nil
		}
		if prune != nil {
			changed, err := prune(state)
			if err != nil {
				return "", err
			}
			if changed {
				continue
			}
		}
		if err := AssertBodyBudget(result); err != nil {
			return "", err
		}
		return result, nil
	}
}

func renderBody(body string, state Record, located *section) (string, error) {
	payload, err := EncodeJSON(state)
	if err != nil {
		return "", err
	}
	var pretty bytes.Buffer
	if err := json.Indent(&pretty, payload, "", "  "); err != nil {
		return "", err
	}
	section := strings.Join([]string{MetadataStart, "<details><summary>Production metadata v1 (managed)</summary>", "", "```json", pretty.String(), "```", "</details>", MetadataEnd}, "\n")
	if located == nil {
		return section + "\n\n" + body, nil
	}
	return body[:located.start] + section + body[located.end:], nil
}

// AssertBodyBudget checks bytes, not runes, before a transport effect.
func AssertBodyBudget(body string) error {
	if len(body) > BodyByteLimit {
		return fault.Refusal{Reason: "Body exceeds 65536-byte cap; reduce unreferenced content before retry"}
	}
	return nil
}
