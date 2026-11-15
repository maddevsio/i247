package publication

import (
	"encoding/json"
	"fmt"
	"strings"
	"time"
)

// Record is a lossless JSON object. Owning slices validate domain fields before
// passing state here; mutation changes only publication-owned fields. Unknown
// fields, including those inside receipts, survive every rewrite.
type Record = map[string]any

func object(value any) Record { result, _ := value.(map[string]any); return result }
func text(value any) string   { result, _ := value.(string); return result }
func entries(value any) []any { result, _ := value.([]any); return result }
func integer(value any) int   { result, _ := value.(float64); return int(result) }

// Receipt finds the retained receipt by identity, never by its visible prose.
func Receipt(state Record, id string) Record {
	for _, item := range entries(state["requests"]) {
		record := object(item)
		if text(record["id"]) == id {
			return record
		}
	}
	return nil
}

// Touch advances canonical version once for a persisted state transition.
func Touch(state Record, now time.Time) {
	state["version"] = float64(integer(state["version"]) + 1)
	state["updatedAt"] = now.UTC().Format("2006-01-02T15:04:05.000Z")
}

// FinishCommand preserves the original start across publication failures.
func FinishCommand(receipt Record, now time.Time, exit int) {
	command := object(receipt["command"])
	command["finishedAt"] = now.UTC().Format("2006-01-02T15:04:05.000Z")
	command["exit"] = float64(exit)
}

// RetainedOperation recovers only the original operation of the expected tool.
// Legacy project aliases are upgraded only after recovering the saved request.
func RetainedOperation(state Record, id, tool, project string) (Record, error) {
	receipt := Receipt(state, id)
	operation := text(receipt["operation"])
	if operation == "" || text(receipt["tool"]) != tool {
		return nil, protocolError("Unknown/legacy retry receipt; provide the original request without inventing a new ID")
	}
	var input Record
	if err := json.Unmarshal([]byte(operation), &input); err != nil {
		return nil, fmt.Errorf("publication: %w", err)
	}
	if text(input["action"]) == "retry" {
		return nil, protocolError("Invalid recursive retry receipt")
	}
	if input["projectId"] == "sample" && project == "i247" {
		input["projectId"] = project
	}
	return input, nil
}

// StoredCommand resolves compact identities without inventing missing sessions.
func StoredCommand(state, receipt Record) Record {
	command := object(receipt["command"])
	result := make(Record, len(command)+3)
	for key, value := range command {
		result[key] = value
	}
	if result["sessionId"] == nil {
		result["sessionId"] = assignmentByID(state, text(command["assignmentId"]))["sessionId"]
	}
	publication := object(receipt["publication"])
	for key, source := range map[string]string{"pr": "pr", "head": "sha"} {
		if result[key] == nil {
			result[key] = publication[source]
		}
	}
	if result["recovery"] == nil {
		result["recovery"] = "Retry " + text(command["verb"]) + " with requestId=" + text(receipt["id"])
	}
	return result
}

func assignments(state Record) []Record {
	result := []Record{object(state["assignment"])}
	for _, item := range entries(state["decisionAssignments"]) {
		result = append(result, object(item))
	}
	for _, item := range entries(state["assignmentHistory"]) {
		result = append(result, object(object(item)["assignment"]))
	}
	return result
}

func assignmentByID(state Record, id string) Record {
	for _, assignment := range assignments(state) {
		if assignment != nil && text(assignment["id"]) == id {
			return assignment
		}
	}
	return nil
}

// CompactCommands replaces repeated identities with retained assignment ids.
func CompactCommands(state Record) {
	for _, item := range entries(state["requests"]) {
		receipt := object(item)
		command := object(receipt["command"])
		if command == nil {
			continue
		}
		for _, owner := range assignments(state) {
			if owner != nil && owner["role"] == command["role"] && owner["sessionId"] == command["sessionId"] {
				command["assignmentId"] = owner["id"]
				delete(command, "sessionId")
				break
			}
		}
		if receipt["publication"] != nil {
			delete(command, "pr")
			delete(command, "head")
		}
		if command["finishedAt"] != nil {
			delete(command, "recovery")
		}
	}
}

// Owner routes comment recovery to the decision's specialist.
func Owner(state Record, id string) Record {
	for _, item := range entries(state["decisions"]) {
		decision := object(item)
		if decision["id"] == id || "comment-"+text(decision["id"]) == id {
			return assignmentByID(state, text(decision["assignmentId"]))
		}
	}
	return object(state["assignment"])
}

// PendingPublications lists pending work only for the active work cycle.
func PendingPublications(state Record) []Record {
	result := []Record{}
	assignment := object(state["assignment"])
	if assignment["active"] != true {
		return result
	}
	for _, item := range entries(state["requests"]) {
		receipt := object(item)
		publication := object(receipt["publication"])
		if publication["status"] == "pending" && publication["workCycle"] == assignment["workCycle"] {
			result = append(result, receipt)
		}
	}
	return result
}

// Pull is the minimal observation required to retire stale projections.
type Pull struct {
	SHA, State string
	Merged     bool
}

// SupersedePublications caches pull observations per call and leaves completed
// evidence intact. A missing observation remains unknown, never superseded.
func SupersedePublications(state Record, requirementsHash string, observe func(int) (*Pull, error)) error {
	pulls := map[int]*Pull{}
	for _, item := range entries(state["requests"]) {
		receipt := object(item)
		publication := object(receipt["publication"])
		if retiredOrCompleted(receipt) {
			continue
		}
		if object(state["requirements"])["hash"] != requirementsHash || object(state["assignment"])["workCycle"] != publication["workCycle"] {
			publication["status"] = "superseded"
			continue
		}
		number := integer(publication["pr"])
		pull := pulls[number]
		if pull == nil {
			var err error
			pull, err = observe(number)
			if err != nil {
				return err
			}
			if pull == nil {
				continue
			}
			pulls[number] = pull
		}
		if pull.SHA != text(publication["sha"]) || pull.State == "closed" || pull.Merged {
			publication["status"] = "superseded"
		}
	}
	return nil
}

func joinedNext(blockers []Blocker) string {
	next := make([]string, 0, len(blockers))
	for _, blocker := range blockers {
		next = append(next, blocker.Next)
	}
	if len(next) == 0 {
		return "Delivery ready"
	}
	return strings.Join(next, "; ")
}

func retiredOrCompleted(receipt Record) bool {
	publication := object(receipt["publication"])
	return publication == nil || publication["status"] == "superseded" || (publication["status"] != "pending" && (receipt["command"] == nil || object(receipt["command"])["finishedAt"] != nil))
}
