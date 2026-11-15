package publication

import (
	"bytes"
	"encoding/json"
	"fmt"
	"regexp"
	"strings"

	"github.com/maddevsio/i247/internal/fault"
)

// MetadataStart opens the canonical metadata block.
const MetadataStart = "<!-- project-24-7:metadata:start -->"

// MetadataEnd closes the canonical metadata block.
const MetadataEnd = "<!-- project-24-7:metadata:end -->"

// BodyByteLimit is the fixed GitHub UTF-8 BODY cap.
const BodyByteLimit = 65536

// DefaultMetadataBudget leaves room for later projections.
const DefaultMetadataBudget = 60000

var (
	fenceLine    = regexp.MustCompile("^ {0,3}(`{3,}|~{3,})(.*)$")
	metadataJSON = regexp.MustCompile("(?s)```json\\n(.*?)\\n```")
)

type section struct {
	start, end int
	content    string
}

func managedSection(body string) (section, error) {
	var markers []int
	offset, width := 0, 0
	var character byte
	lines := strings.Split(body, "\n")
	for _, line := range lines {
		delimiter := fenceLine.FindStringSubmatch(line)
		code := width > 0 || delimiter != nil
		width, character = nextFence(width, character, delimiter)

		if !code && (strings.TrimSpace(line) == MetadataStart || strings.TrimSpace(line) == MetadataEnd) {
			markers = append(markers, offset)
		}
		offset += len(line) + 1
	}
	if len(markers) == 0 {
		return section{}, nil
	}
	if len(markers) != 2 {
		return section{}, protocolError("Malformed or duplicate managed metadata markers")
	}
	first, _, _ := strings.Cut(body[markers[0]:], "\n")
	last, _, _ := strings.Cut(body[markers[1]:], "\n")
	if strings.TrimSpace(first) != MetadataStart || strings.TrimSpace(last) != MetadataEnd {
		return section{}, protocolError("Malformed or duplicate managed metadata markers")
	}
	return section{markers[0], markers[1] + len(last), body[markers[0]+len(first) : markers[1]]}, nil
}

// ReadBodyState locates structural metadata outside code fences. Domain schemas
// and requirements extraction are validated by the consuming task/PR slice.
func ReadBodyState(body, issue string) (Record, error) {
	located, err := managedSection(body)
	if err != nil {
		return nil, fmt.Errorf("publication: %w", err)
	}
	if located.end == 0 {
		return Record{}, nil
	}
	if len(located.content) > BodyByteLimit {
		return nil, fault.Refusal{Reason: "Production metadata exceeds 65536-byte cap"}
	}
	match := metadataJSON.FindStringSubmatch(located.content)
	if match == nil {
		return nil, protocolError("Missing production metadata JSON")
	}
	var state Record
	if err := json.Unmarshal([]byte(match[1]), &state); err != nil {
		return nil, fmt.Errorf("publication: %w", err)
	}
	if repositoryAlias(text(state["issue"])) != repositoryAlias(issue) && !creatingIssue(state, issue) {
		return nil, protocolError("Production metadata names a different issue")
	}
	return state, nil
}

func creatingIssue(state Record, issue string) bool {
	index := strings.LastIndex(issue, "/")
	if index < 0 || repositoryAlias(text(state["issue"])) != repositoryAlias(issue[:index]+"/0") {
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
		return nil, fmt.Errorf("publication: %w", err)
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
		return "", fmt.Errorf("publication: %w", err)
	}
	if integer(state["schemaVersion"]) > 1 || integer(original["schemaVersion"]) > 1 {
		return "", fault.Refusal{Reason: "metadata written by a newer factory; update the runtime"}
	}
	located, _ := managedSection(body)
	CompactCommands(state)
	for {
		result, err := renderBody(body, state, located)
		if err != nil {
			return "", fmt.Errorf("publication: %w", err)
		}
		if len(result) <= budget && len(result) <= BodyByteLimit {
			return result, nil
		}
		if prune != nil {
			changed, err := prune(state)
			if err != nil {
				return "", fmt.Errorf("publication: %w", err)
			}
			if changed {
				continue
			}
		}
		if err := AssertBodyBudget(result); err != nil {
			return "", fmt.Errorf("publication: %w", err)
		}
		return result, nil
	}
}

func renderBody(body string, state Record, located section) (string, error) {
	var pretty bytes.Buffer
	encoder := json.NewEncoder(&pretty)
	encoder.SetEscapeHTML(false)
	encoder.SetIndent("", "  ")
	if err := encoder.Encode(state); err != nil {
		return "", fmt.Errorf("publication: %w", err)
	}
	section := strings.Join([]string{MetadataStart, "<details><summary>Production metadata v1 (managed)</summary>", "", "```json", strings.TrimSuffix(pretty.String(), "\n"), "```", "</details>", MetadataEnd}, "\n")
	if located.end == 0 {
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

func nextFence(width int, character byte, delimiter []string) (int, byte) {
	if delimiter == nil {
		return width, character
	}
	if width == 0 {
		return len(delimiter[1]), delimiter[1][0]
	}
	if delimiter[1][0] == character && len(delimiter[1]) >= width && strings.TrimSpace(delimiter[2]) == "" {
		return 0, character
	}
	return width, character
}

func decodeObject(payload []byte) (Record, error) {
	var result Record
	if err := json.Unmarshal(payload, &result); err != nil {
		return nil, fmt.Errorf("decode publication object: %w", err)
	}
	return result, nil
}
