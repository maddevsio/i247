package native

import (
	"encoding/json"
	"math"
	"strconv"
	"strings"
)

func appendJSONAtom(result []byte, atom any) []byte {
	switch value := atom.(type) {
	case string:
		return appendJSONString(result, value)
	case bool:
		return strconv.AppendBool(result, value)
	case json.Number:
		return append(result, javascriptNumber(value)...)
	default:
		return append(result, "null"...)
	}
}

func javascriptNumber(number json.Number) string {
	value, err := strconv.ParseFloat(string(number), 64)
	if err != nil || math.IsInf(value, 0) {
		return "null"
	}
	if value == 0 {
		return "0"
	}
	absolute := math.Abs(value)
	if absolute >= 1e-6 && absolute < 1e21 {
		return strconv.FormatFloat(value, 'f', -1, 64)
	}
	parts := strings.Split(strconv.FormatFloat(value, 'e', -1, 64), "e")
	exponent := strings.TrimLeft(parts[1], "+-0")
	if strings.HasPrefix(parts[1], "-") {
		return parts[0] + "e-" + exponent
	}
	return parts[0] + "e+" + exponent
}

func appendJSONString(result []byte, value string) []byte {
	result = append(result, '"')
	const digits = "0123456789abcdef"
	for _, character := range value {
		switch character {
		case '"', '\\':
			result = append(result, '\\', byte(character))
		case '\b':
			result = append(result, `\b`...)
		case '\f':
			result = append(result, `\f`...)
		case '\n':
			result = append(result, `\n`...)
		case '\r':
			result = append(result, `\r`...)
		case '\t':
			result = append(result, `\t`...)
		default:
			if character < 32 {
				result = append(result, '\\', 'u', '0', '0', digits[character/16], digits[character%16])
			} else {
				result = append(result, string(character)...)
			}
		}
	}
	return append(result, '"')
}
