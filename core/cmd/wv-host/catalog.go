package main

import (
	"bytes"
	"encoding/json"
	"strings"
	"unicode"
	"unicode/utf16"
	"unicode/utf8"
)

// Re-encode the public shape only. A mistakenly expanded engine response must
// never disclose server addresses, authentication fields, or control tokens.
type catalog struct {
	Version    int        `json:"version"`
	Ready      bool       `json:"ready"`
	SystemPort uint16     `json:"systemPort"`
	Entries    []endpoint `json:"entries"`
}

type endpoint struct {
	Name      string  `json:"name"`
	Port      uint16  `json:"port"`
	SmartPort *uint16 `json:"smartPort"`
}

// Go's default unmarshal accepts duplicate keys, missing fields and arbitrary
// case. Require exactly the case-sensitive v2 fields, including nullable ones.
func exactObject(data []byte, fields map[string]any) bool {
	decoder := json.NewDecoder(bytes.NewReader(data))
	if start, err := decoder.Token(); err != nil || start != json.Delim('{') {
		return false
	}
	for decoder.More() {
		key, err := decoder.Token()
		name, ok := key.(string)
		if err != nil || !ok || fields[name] == nil || decoder.Decode(fields[name]) != nil {
			return false
		}
		delete(fields, name)
	}
	end, err := decoder.Token()
	return err == nil && end == json.Delim('}') && len(fields) == 0 && len(bytes.TrimSpace(data[decoder.InputOffset():])) == 0
}

func validated(body []byte) []byte {
	var table catalog
	var rows []json.RawMessage
	if !utf8.Valid(body) || !exactObject(body, map[string]any{
		"version": &table.Version, "ready": &table.Ready, "systemPort": &table.SystemPort, "entries": &rows,
	}) || !table.Ready || table.Version != 2 || rows == nil || len(rows) > 32 {
		return nil
	}
	used := make(map[uint16]bool)
	acceptPort := func(port uint16) bool {
		if port < 1024 || port == 18643 || port == 18644 || used[port] {
			return false
		}
		used[port] = true
		return true
	}
	if !acceptPort(table.SystemPort) {
		return nil
	}
	table.Entries = make([]endpoint, len(rows))
	for i, row := range rows {
		e := &table.Entries[i]
		if !exactObject(row, map[string]any{"name": &e.Name, "port": &e.Port, "smartPort": &e.SmartPort}) ||
			strings.TrimSpace(e.Name) == "" || len(utf16.Encode([]rune(e.Name))) > 96 ||
			strings.IndexFunc(e.Name, unicode.IsControl) >= 0 || !acceptPort(e.Port) ||
			(e.SmartPort != nil && !acceptPort(*e.SmartPort)) {
			return nil
		}
	}
	result, err := json.Marshal(table)
	if err != nil || len(result) > maxCatalog {
		return nil
	}
	return result
}
