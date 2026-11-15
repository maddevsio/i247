package publication

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"time"
)

// CommandReceipt hashes the original JSON wire order, as TS JSON.stringify does.
// The caller supplies validated actor/request JSON rather than a Go map whose
// sorted keys would silently change the stable same-request identity.
func CommandReceipt(actorJSON, requestJSON json.RawMessage, details Record, now time.Time) (Record, error) {
	var actor Record
	if err := decodeRecord(actorJSON, &actor); err != nil {
		return nil, err
	}
	var request any
	if err := json.Unmarshal(requestJSON, &request); err != nil {
		return nil, err
	}
	payload := append([]byte(`{"actor":`), actorJSON...)
	payload = append(payload, []byte(`,"request":`)...)
	payload = append(payload, requestJSON...)
	payload = append(payload, '}')
	hash := sha256.Sum256(payload)
	digest := hex.EncodeToString(hash[:])
	command := make(Record, len(details)+5)
	for key, value := range details {
		command[key] = value
	}
	command["role"] = actor["role"]
	command["sessionId"] = actor["sessionId"]
	command["startedAt"] = now.UTC().Format("2006-01-02T15:04:05.000Z")
	command["finishedAt"] = nil
	command["exit"] = nil
	return Record{"id": "command-" + digest, "digest": digest, "publication": nil, "command": command}, nil
}
