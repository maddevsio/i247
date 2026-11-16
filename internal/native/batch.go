package native

import (
	"context"
	"fmt"
	"strings"

	"github.com/maddevsio/i247/internal/fault"
)

type finalNativeOperations struct {
	keys       []string
	operations map[string]Operation
}

func finalOperations(operations []Operation) finalNativeOperations {
	result := finalNativeOperations{operations: map[string]Operation{}}
	for _, operation := range operations {
		key := operationKey(operation)
		if _, exists := result.operations[key]; !exists {
			result.keys = append(result.keys, key)
		}
		result.operations[key] = operation
	}
	return result
}

func operationKey(operation Operation) string {
	suffix := operation.Field
	if operation.Kind == "dependency" {
		edge := operation.To
		if edge == nil {
			edge = operation.From
		}
		suffix = *edge
	}
	return operation.Issue + "/" + operation.Kind + "/" + suffix
}

// PublishBatch uses the persisted plan as its retry source. Completed final states
// supersede intermediate removals, so explicit retries never replay an old edge.
func (client Client) PublishBatch(ctx context.Context, plan Plan) error {
	if err := ValidatePlan(plan); err != nil {
		return err
	}
	final := finalOperations(plan.Operations)
	completed := map[string]bool{}
	for _, key := range final.keys {
		operation := final.operations[key]
		value, err := client.observeOperationValue(ctx, plan, operation)
		if err != nil {
			return err
		}
		if sameValue(optionalPointer(value), operation.To) {
			completed[key] = true
		}
	}
	for _, operation := range plan.Operations {
		if completed[operationKey(operation)] {
			continue
		}
		target, err := client.mutationTarget(plan, operation)
		if err != nil {
			return err
		}
		if _, err := client.ApplyOperation(ctx, target.Repository, target.Number, operation); err != nil {
			return err
		}
	}
	return client.verifyBatch(ctx, plan, final)
}

func (client Client) verifyBatch(ctx context.Context, plan Plan, final finalNativeOperations) error {
	for _, key := range final.keys {
		operation := final.operations[key]
		value, err := client.observeOperationValue(ctx, plan, operation)
		if err != nil {
			return err
		}
		state, err := nativeOperationState(value, operation)
		if err != nil {
			return err
		}
		if state != "done" {
			return fault.Refusal{Reason: "Native verification failed; reconcile before cleanup"}
		}
	}
	return nil
}

func (client Client) mutationTarget(plan Plan, operation Operation) (Target, error) {
	target, err := PlanTarget(plan, operation.Issue)
	if err != nil {
		return Target{}, err
	}
	observed, err := client.CanonicalRepository(target.Repository)
	if err != nil {
		return Target{}, fmt.Errorf("native target repository: %w", err)
	}
	expected, err := client.CanonicalRepository(plan.Repository)
	if err != nil {
		return Target{}, fmt.Errorf("native plan repository: %w", err)
	}
	if !strings.EqualFold(observed, expected) {
		return Target{}, fault.Refusal{Reason: "Native mutation target outside configured repository"}
	}
	return target, nil
}

func (client Client) observeTarget(ctx context.Context, plan Plan, operation Operation) (Issue, error) {
	target, err := client.mutationTarget(plan, operation)
	if err != nil {
		return Issue{}, err
	}
	return client.ReadIssue(ctx, target.Repository, target.Number)
}

func (client Client) observeOperationValue(ctx context.Context, plan Plan, operation Operation) (Optional[string], error) {
	issue, err := client.observeTarget(ctx, plan, operation)
	if err != nil {
		return Optional[string]{}, err
	}
	return operationValue(issue, operation)
}
