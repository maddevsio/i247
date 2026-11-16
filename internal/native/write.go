package native

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"

	"github.com/maddevsio/i247/internal/fault"
)

func mutationSelection(operation Operation) string {
	id := string(appendJSONString(nil, operation.Issue))
	target := "null"
	if operation.To != nil {
		target = string(appendJSONString(nil, *operation.To))
	}
	switch operation.Kind {
	case "type":
		return "updateIssue(input:{id:" + id + ",issueTypeId:" + target + "})"
	case "priority":
		value := "delete:true"
		if operation.To != nil {
			value = "singleSelectOptionId:" + target
		}
		return "setIssueFieldValue(input:{issueId:" + id + ",issueFields:[{fieldId:" + string(appendJSONString(nil, operation.Field)) + "," + value + "}]})"
	case "parent":
		if operation.To == nil {
			return "removeSubIssue(input:{issueId:" + string(appendJSONString(nil, *operation.From)) + ",subIssueId:" + id + "})"
		}
		return "addSubIssue(input:{issueId:" + target + ",subIssueId:" + id + ",replaceParent:false})"
	default:
		method, edge := "addBlockedBy", operation.To
		if operation.To == nil {
			method = "removeBlockedBy"
			edge = operation.From
		}
		return method + "(input:{issueId:" + id + ",blockingIssueId:" + string(appendJSONString(nil, *edge)) + "})"
	}
}

// ApplyOperation observes before any effect and verifies the requested state afterward.
// It never retries a mutation after a transport failure or uncertain acknowledgement.
func (client Client) ApplyOperation(ctx context.Context, repository string, number int, operation Operation) (bool, error) {
	relation := operation.Kind == "parent" || operation.Kind == "dependency"
	if relation && (operation.From == nil) == (operation.To == nil) {
		return false, fault.Refusal{Reason: "Invalid native relation transition"}
	}
	issue, err := client.ReadIssue(ctx, repository, number)
	if err != nil {
		return false, err
	}
	state, err := OperationState(issue, operation)
	if err != nil {
		return false, err
	}
	if state == "done" {
		return false, nil
	}
	if err := client.requireLocalPeer(ctx, repository, operation); err != nil {
		return false, err
	}
	query := "mutation{change:" + mutationSelection(operation) + "{clientMutationId}}"
	raw, err := queryNative[json.RawMessage](ctx, client, query, map[string]any{}, true)
	if err != nil {
		return false, err
	}
	if err := validateMutationAck(raw); err != nil {
		return false, err
	}
	readback, err := client.ReadIssue(ctx, repository, number)
	if err != nil {
		return false, err
	}
	state, err = OperationState(readback, operation)
	if err != nil {
		return false, err
	}
	if state != "done" {
		return false, fault.Refusal{Reason: "Native mutation readback mismatch; explicitly retry the same command"}
	}
	return true, nil
}

func (client Client) requireLocalPeer(ctx context.Context, repository string, operation Operation) error {
	if operation.Kind != "parent" && operation.Kind != "dependency" {
		return nil
	}
	peer := operation.To
	if peer == nil {
		peer = operation.From
	}
	query := "query NativePeerScope($id:ID!){node(id:$id){... on Issue{id repository{nameWithOwner}}} " + rateLimitSelection + "}"
	raw, err := client.API.GraphQL(ctx, query, map[string]any{"id": *peer}, false)
	if err != nil {
		return fmt.Errorf("observe native peer: %w", err)
	}
	response, err := decodeNative[struct {
		Node *struct {
			ID         string
			Repository struct{ NameWithOwner string }
		}
	}](raw)
	if err != nil {
		return foreignPeer()
	}
	if err := validateNativeCost(raw); err != nil {
		return foreignPeer()
	}
	if response.Node == nil || response.Node.ID != *peer {
		return foreignPeer()
	}
	observed, err := client.CanonicalRepository(response.Node.Repository.NameWithOwner)
	if err != nil {
		return foreignPeer()
	}
	expected, err := client.CanonicalRepository(repository)
	if err != nil {
		return fmt.Errorf("native mutation repository: %w", err)
	}
	if !strings.EqualFold(observed, expected) {
		return foreignPeer()
	}
	return nil
}

func validateMutationAck(raw json.RawMessage) error {
	value, err := parseDomainJSON(raw)
	if err != nil {
		return err
	}
	change, _ := jsonProperty(value, "change")
	id, exists := jsonProperty(change, "clientMutationId")
	if !exists || !nullableJSONText(id) {
		return fmt.Errorf("native mutation acknowledgement unavailable; observe before retry")
	}
	return nil
}

func foreignPeer() error {
	return fault.Refusal{Reason: "Native relation target outside the configured repository or unavailable; reconcile explicitly"}
}
