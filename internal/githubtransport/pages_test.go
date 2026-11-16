package githubtransport

import (
	"context"
	"errors"
	"reflect"
	"testing"
)

func TestPagesTraversal(t *testing.T) {
	calls := 0
	cursorValue := "next"
	result, err := Pages(context.Background(), func(_ context.Context, cursor *string) (Connection[int], error) {
		calls++
		if cursor == nil {
			return Connection[int]{Nodes: []int{1}, PageInfo: PageInfo{HasNextPage: true, EndCursor: &cursorValue}}, nil
		}
		if *cursor != "next" {
			t.Fatal(*cursor)
		}
		return Connection[int]{Nodes: []int{2}}, nil
	})
	if err != nil || !reflect.DeepEqual(result, []int{1, 2}) || calls != 2 {
		t.Fatalf("%v %v", result, err)
	}
}

func TestPagesStallsAndFailures(t *testing.T) {
	empty, repeated := "", "repeated"
	for _, cursor := range []*string{nil, &empty, &repeated} {
		calls := 0
		result, err := Pages(context.Background(), func(context.Context, *string) (Connection[int], error) {
			calls++
			return Connection[int]{Nodes: []int{calls}, PageInfo: PageInfo{HasNextPage: true, EndCursor: cursor}}, nil
		})
		if err == nil || result != nil || calls > 2 {
			t.Fatalf("%v %v calls %d", result, err, calls)
		}
	}
	sentinel := errors.New("page unavailable")
	if _, err := Pages(context.Background(), func(context.Context, *string) (Connection[int], error) { return Connection[int]{}, sentinel }); !errors.Is(err, sentinel) {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := Pages(ctx, func(context.Context, *string) (Connection[int], error) {
		t.Fatal("observer called after cancellation")
		return Connection[int]{}, nil
	}); !errors.Is(err, context.Canceled) {
		t.Fatal(err)
	}
}
