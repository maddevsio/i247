package native

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"sort"
	"strconv"
	"strings"
)

type jsonMember struct {
	key   string
	value jsonValue
}
type jsonValue struct {
	atom      any
	object    []jsonMember
	array     []jsonValue
	delimiter json.Delim
}

// JSONDigest hashes JSON.parse/stringify-normalized domain JSON. Object insertion
// order is retained, with integer-index keys first as required by JavaScript.
func JSONDigest(data json.RawMessage) (string, error) {
	value, err := parseDomainJSON(data)
	if err != nil {
		return "", err
	}
	return digestValue(value), nil
}

func parseDomainJSON(data []byte) (jsonValue, error) {
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.UseNumber()
	value, err := readDomainJSON(decoder)
	if err != nil {
		return jsonValue{}, err
	}
	if _, err := decoder.Token(); err != io.EOF {
		return jsonValue{}, fmt.Errorf("native JSON must contain exactly one value")
	}
	return value, nil
}

func readDomainJSON(decoder *json.Decoder) (jsonValue, error) {
	token, err := decoder.Token()
	if err != nil {
		return jsonValue{}, fmt.Errorf("decode native JSON: %w", err)
	}
	delimiter, compound := token.(json.Delim)
	if !compound {
		return jsonValue{atom: token}, nil
	}
	value := jsonValue{delimiter: delimiter}
	for decoder.More() {
		if delimiter == '{' {
			key, err := decoder.Token()
			if err != nil {
				return jsonValue{}, fmt.Errorf("decode native JSON key: %w", err)
			}
			child, err := readDomainJSON(decoder)
			if err != nil {
				return jsonValue{}, err
			}
			value.object = putJSONMember(value.object, key.(string), child)
		} else {
			child, err := readDomainJSON(decoder)
			if err != nil {
				return jsonValue{}, err
			}
			value.array = append(value.array, child)
		}
	}
	if _, err := decoder.Token(); err != nil {
		return jsonValue{}, fmt.Errorf("close native JSON: %w", err)
	}
	return value, nil
}

func putJSONMember(members []jsonMember, key string, value jsonValue) []jsonMember {
	for index, member := range members {
		if member.key == key {
			members[index].value = value
			return members
		}
	}
	return append(members, jsonMember{key: key, value: value})
}

func digestValue(value jsonValue) string {
	sum := sha256.Sum256(appendDomainJSON(value))
	return hex.EncodeToString(sum[:])
}

func appendDomainJSON(value jsonValue) []byte {
	return appendJSONValue(nil, value, -1)
}

func appendJSONValue(result []byte, value jsonValue, depth int) []byte {
	childDepth := depth
	colon := ":"
	if depth >= 0 {
		childDepth++
		colon = ": "
	}
	switch value.delimiter {
	case '{':
		members := append([]jsonMember{}, value.object...)
		sort.SliceStable(members, func(a, b int) bool {
			first, firstIndex := jsonIndex(members[a].key)
			second, secondIndex := jsonIndex(members[b].key)
			if firstIndex != secondIndex {
				return firstIndex
			}
			return firstIndex && first < second
		})
		result = append(result, '{')
		for index, member := range members {
			result = jsonSeparator(result, index, depth)
			result = appendJSONString(result, member.key)
			result = append(result, colon...)
			result = appendJSONValue(result, member.value, childDepth)
		}
		return closeJSON(result, '}', len(members), depth)
	case '[':
		result = append(result, '[')
		for index, item := range value.array {
			result = jsonSeparator(result, index, depth)
			result = appendJSONValue(result, item, childDepth)
		}
		return closeJSON(result, ']', len(value.array), depth)
	default:
		return appendJSONAtom(result, value.atom)
	}
}

func jsonIndex(key string) (uint64, bool) {
	number, err := strconv.ParseUint(key, 10, 32)
	return number, err == nil && number < 4294967295 && strconv.FormatUint(number, 10) == key
}

func jsonSeparator(result []byte, index, depth int) []byte {
	if index > 0 {
		result = append(result, ',')
	}
	if depth >= 0 {
		result = append(result, '\n')
		result = append(result, strings.Repeat("  ", depth+1)...)
	}
	return result
}

func closeJSON(result []byte, delimiter byte, count, depth int) []byte {
	if count > 0 && depth >= 0 {
		result = append(result, '\n')
		result = append(result, strings.Repeat("  ", depth)...)
	}
	return append(result, delimiter)
}
