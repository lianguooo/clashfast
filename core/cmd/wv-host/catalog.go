package main

import (
	"bytes"
	"encoding/json"
	"strings"
	"unicode"
	"unicode/utf8"
)

// Re-encode the public shape only. A mistakenly expanded engine response must
// never disclose server addresses, authentication fields, or control tokens.
type node struct {
	ID     string `json:"id"`
	Name   string `json:"name"`
	Source string `json:"source"`
}

type catalog struct {
	Version  int    `json:"version"`
	Ready    bool   `json:"ready"`
	Revision string `json:"revision"`
	More     bool   `json:"more"`
	Nodes    []node `json:"nodes"`
}

type boundPort struct {
	Version int    `json:"version"`
	Ready   bool   `json:"ready"`
	Port    uint16 `json:"port"`
}

// Default Unmarshal accepts duplicate keys, missing fields and arbitrary case.
// Callers use pointer targets when null must be distinguished from a zero value.
func exactObject(data []byte, fields map[string]any) bool {
	if !utf8.Valid(data) {
		return false
	}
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
	return err == nil && end == json.Delim('}') && len(fields) == 0 &&
		len(bytes.Trim(data[decoder.InputOffset():], " \r\n\t")) == 0
}

func digest(s string) bool {
	if len(s) != 64 {
		return false
	}
	for _, c := range s {
		if !(c >= '0' && c <= '9' || c >= 'a' && c <= 'f') {
			return false
		}
	}
	return true
}

func label(s string, limit int) bool {
	// Mirror the controller's redaction of subscription URLs and userinfo.
	return len(s) <= limit && strings.TrimSpace(s) != "" && strings.IndexFunc(s, unicode.IsControl) < 0 &&
		!strings.Contains(s, "://") && !strings.Contains(s, "@")
}

// Only ready responses are forwarded. Missing or malformed fields, and any
// not-ready result, are normalized to the operation's fixed offline response.
func validatedNodes(body []byte) []byte {
	var table catalog
	var more *bool
	var rows []json.RawMessage
	if !exactObject(body, map[string]any{
		"version": &table.Version, "ready": &table.Ready, "revision": &table.Revision,
		"more": &more, "nodes": &rows,
	}) || table.Version != 3 || !table.Ready || !digest(table.Revision) ||
		more == nil || rows == nil || len(rows) > 128 || (*more && len(rows) != 128) {
		return nil
	}
	table.More = *more
	table.Nodes = make([]node, len(rows))
	seen := make(map[string]bool, len(rows))
	for i, row := range rows {
		n := &table.Nodes[i]
		if !exactObject(row, map[string]any{"id": &n.ID, "name": &n.Name, "source": &n.Source}) ||
			!digest(n.ID) || seen[n.ID] || !label(n.Name, 512) || !label(n.Source, 128) {
			return nil
		}
		seen[n.ID] = true
	}
	result, err := json.Marshal(table)
	if err != nil || len(result) > maxCatalog {
		return nil
	}
	return result
}

func validatedBinding(body []byte) []byte {
	var b boundPort
	if !exactObject(body, map[string]any{"version": &b.Version, "ready": &b.Ready, "port": &b.Port}) ||
		b.Version != 3 || !b.Ready || b.Port < 1024 || b.Port == 18643 || b.Port == 18644 {
		return nil
	}
	result, err := json.Marshal(b)
	if err != nil {
		return nil
	}
	return result
}
