package main

import (
	"bufio"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"strings"
	"testing"
)

const (
	nodeID = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
	browse = `{"op":"nodesV3","page":0}`
	assign = `{"op":"bindV3","mode":"global","id":"` + nodeID + `"}`
	follow = `{"op":"bindV3","mode":"system","id":""}`
	listed = `{"version":3,"ready":true,"revision":"` + nodeID + `","more":false,"nodes":[{"id":"` + nodeID + `","name":"Tokyo","source":"provider"}]}`
	bound  = `{"version":3,"ready":true,"port":19641}`
)

func frame(msg string) *bytes.Buffer {
	var b bytes.Buffer
	_ = binary.Write(&b, binary.LittleEndian, uint32(len(msg)))
	b.WriteString(msg)
	return &b
}

func TestRequestValidationBeforeDial(t *testing.T) {
	for _, input := range []string{
		"", "{}", `{"op":"entriesV2"}`, `{"op":"nodesV3"}`, browse + "[]", browse + "\u00a0",
		browse + strings.Repeat(" ", maxRequest), `{"op":"nodesV3","page":0,"url":"http://host"}`,
		`{"op":"nodesV3","page":0,"page":0}`, `{"OP":"nodesV3","page":0}`,
		`{"op":"nodesV3","page":-1}`, `{"op":"nodesV3","page":2147483648}`,
		`{"op":"nodesV3","page":0.5}`, `{"op":"nodesV3","page":"0"}`, `{"op":"nodesV3","page":null}`,
		`{"op":"bindV3","page":0}`, `{"op":"bindV3","mode":"system"}`,
		`{"op":"bindV3","mode":"system","id":null}`, `{"op":"bindV3","mode":"system","id":"","port":1080}`,
		`{"op":"bindV3","op":"bindV3","mode":"system","id":""}`,
		strings.Replace(assign, "global", "system", 1), strings.Replace(assign, "global", "direct", 1),
		strings.Replace(assign, nodeID, strings.ToUpper(nodeID), 1), strings.Replace(assign, nodeID, nodeID[1:], 1),
		strings.Replace(follow, "system", "smart", 1), strings.Replace(follow, "system", "global", 1),
	} {
		var out bytes.Buffer
		err := serve(frame(input), &out, func(context.Context, bool) (net.Conn, error) {
			t.Fatal("invalid request reached IPC")
			return nil, nil
		})
		if err == nil || out.Len() != 0 {
			t.Fatalf("invalid frame accepted: %q", input)
		}
	}
	if _, ok := readRequest(bytes.NewReader([]byte{5, 0, 0, 0, 1})); ok {
		t.Fatal("truncated frame accepted")
	}
}

func TestCatalogValidation(t *testing.T) {
	for _, bad := range [][2]string{
		{`"version":3`, `"version":2`}, {`"version":3`, `"version":3,"version":3`},
		{`"ready"`, `"Ready"`}, {"true", "false"}, {"false", "null"}, {"false", "true"},
		{nodeID, strings.ToUpper(nodeID)}, {`"id":"` + nodeID, `"id":"` + nodeID[:63]},
		{"Tokyo", "  "}, {"Tokyo", `bad\rname`}, {"Tokyo", strings.Repeat("🌏", 129)},
		{"Tokyo", "user@proxy.invalid"}, {"provider", "https://example.invalid/subscription"},
		{"Tokyo", "\xff"}, {"provider", "  "}, {"provider", `bad\u0085label`}, {"provider", strings.Repeat("🌏", 33)},
		{`,"source":"provider"`, ""}, {`"name"`, `"server":"private","name"`},
		{`"nodes"`, `"uuid":"private","nodes"`}, {`"nodes"`, `"nodes":null,"nodes"`},
	} {
		s := strings.Replace(listed, bad[0], bad[1], 1)
		if validatedNodes([]byte(s)) != nil {
			t.Fatalf("accepted %s", s)
		}
	}
	empty := listed[:strings.IndexByte(listed, '[')] + "[]}"
	if string(validatedNodes([]byte(empty))) != empty || validatedNodes([]byte(listed+"{}")) != nil ||
		validatedNodes([]byte(strings.Replace(empty, "[]", "null", 1))) != nil {
		t.Fatal("wrong empty or malformed envelope result")
	}
}

func TestFullUTF8Page(t *testing.T) {
	for _, text := range []string{"🌏", "<"} {
		page := catalog{Version: 3, Ready: true, Revision: nodeID, More: true}
		for i := 0; i < 128; i++ {
			page.Nodes = append(page.Nodes, node{
				ID: fmt.Sprintf("%064x", i), Name: strings.Repeat(text, 512/len(text)), Source: strings.Repeat(text, 128/len(text)),
			})
		}
		raw, err := json.Marshal(page)
		if err != nil || len(raw) < 32<<10 || len(raw) > maxCatalog || !bytes.Equal(validatedNodes(raw), raw) {
			t.Fatalf("rejected valid page: %d bytes", len(raw))
		}
		page.Nodes = append(page.Nodes, node{ID: nodeID, Name: "Tokyo", Source: "provider"})
		raw, _ = json.Marshal(page)
		if validatedNodes(raw) != nil {
			t.Fatal("accepted too many nodes")
		}
		page.Nodes = page.Nodes[:128]
		page.Nodes[1].ID = page.Nodes[0].ID
		raw, _ = json.Marshal(page)
		if validatedNodes(raw) != nil {
			t.Fatal("accepted duplicate ID")
		}
	}
}

func TestBoundPortValidation(t *testing.T) {
	for _, port := range []string{"1024", "65535"} {
		reply := strings.Replace(bound, "19641", port, 1)
		if string(validatedBinding([]byte(reply))) != reply {
			t.Fatalf("rejected port %s", port)
		}
	}
	for _, invalid := range []string{"null", "0", "1023", "18643", "18644", "65536", "1.5", `"19641"`, `19641,"port":19641`, `19641,"secret":"never expose"`} {
		if validatedBinding([]byte(strings.Replace(bound, "19641", invalid, 1))) != nil {
			t.Fatalf("accepted port %s", invalid)
		}
	}
	for _, bad := range []string{bound + "[]", strings.Replace(bound, "true", "false", 1), strings.Replace(bound, `"version":3`, `"version":2`, 1), listed} {
		if validatedBinding([]byte(bad)) != nil {
			t.Fatalf("accepted invalid binding %s", bad)
		}
	}
}

func TestOnlyOneAuthenticatedEndpoint(t *testing.T) {
	for _, which := range []string{"none", "both", "untrusted"} {
		for _, tc := range []struct{ input, want string }{{browse, offlineNodes}, {assign, offlineBind}} {
			var out bytes.Buffer
			err := serve(frame(tc.input), &out, func(_ context.Context, service bool) (net.Conn, error) {
				if which == "none" {
					return nil, nil
				}
				if which == "untrusted" && service {
					return nil, os.ErrPermission
				}
				local, peer := net.Pipe()
				t.Cleanup(func() { peer.Close() })
				return local, nil
			})
			if err != nil || !bytes.Equal(out.Bytes(), frame(tc.want).Bytes()) {
				t.Fatalf("failed to block %s", which)
			}
		}
	}
}

func TestOnlyWhitelistedOperationsReachController(t *testing.T) {
	const nodes = "/wayline/nodesV3?page="
	const bind = "/wayline/bindV3"
	for _, tc := range []struct {
		service              bool
		input, path, payload string
		code                 int
		body, want           string
	}{
		{false, browse, nodes + "0", "", 200, listed, listed},
		{true, `{ "page":2147483647, "op" : "nodesV3" }`, nodes + "2147483647", "", 200, listed, listed},
		{false, assign, bind, `{"mode":"global","id":"` + nodeID + `"}`, 200, bound, bound},
		{true, strings.Replace(assign, "global", "smart", 1), bind, `{"mode":"smart","id":"` + nodeID + `"}`, 200, bound, bound},
		{false, follow, bind, `{"mode":"system","id":""}`, 200, bound, bound},
		{true, browse, nodes + "0", "", 403, listed, offlineNodes},
		{false, browse, nodes + "0", "", 200, listed + strings.Repeat(" ", maxCatalog), offlineNodes},
		{false, browse, nodes + "0", "", 200, strings.Replace(listed, `"id"`, `"token":"private","id"`, 1), offlineNodes},
		{true, follow, bind, `{"mode":"system","id":""}`, 302, bound, offlineBind},
		{false, follow, bind, `{"mode":"system","id":""}`, 200, bound + strings.Repeat(" ", maxBinding), offlineBind},
		{true, follow, bind, `{"mode":"system","id":""}`, 200, listed, offlineBind},
	} {
		var out bytes.Buffer
		seen := make(chan bool, 1)
		err := serve(frame(tc.input), &out, func(_ context.Context, service bool) (net.Conn, error) {
			if service != tc.service {
				return nil, nil
			}
			client, peer := net.Pipe()
			go func() {
				defer peer.Close()
				req, e := http.ReadRequest(bufio.NewReader(peer))
				if e != nil {
					seen <- false
					return
				}
				payload, e := io.ReadAll(req.Body)
				req.Body.Close()
				correctMethod := req.Method == "GET" && tc.payload == "" || req.Method == "POST" && tc.payload != "" && req.Header.Get("Content-Type") == "application/json"
				seen <- e == nil && correctMethod && req.RequestURI == tc.path && req.Host == "localhost" && string(payload) == tc.payload
				fmt.Fprintf(peer, "HTTP/1.1 %d %s\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: %d\r\nConnection: close\r\n\r\n%s", tc.code, http.StatusText(tc.code), len(tc.body), tc.body)
			}()
			return client, nil
		})
		if err != nil || !<-seen || !bytes.Equal(out.Bytes(), frame(tc.want).Bytes()) {
			t.Fatalf("unexpected result for %s, status %d: %s", tc.path, tc.code, out.String())
		}
	}
}

func TestInstalledExtensionIdentity(t *testing.T) {
	const dir = "../../../chrome/"
	body, err := os.ReadFile(dir + "apps/extension/public/manifest.json")
	if os.IsNotExist(err) {
		t.Skip("extension sources are separate")
	}
	if err != nil {
		t.Fatal(err)
	}
	var m struct {
		Key string `json:"key"`
	}
	if err = json.Unmarshal(body, &m); err != nil {
		t.Fatal(err)
	}
	key, err := base64.StdEncoding.DecodeString(m.Key)
	if err != nil {
		t.Fatal(err)
	}
	hash := sha256.Sum256(key)
	var id strings.Builder
	for _, b := range hash[:16] {
		id.WriteByte('a' + b/16)
		id.WriteByte('a' + b%16)
	}
	if origin != "chrome-extension://"+id.String()+"/" {
		t.Fatal("manifest key mismatch")
	}
	for _, script := range []string{"install.command", "install.ps1"} {
		s, err := os.ReadFile(dir + "install/" + script)
		if err != nil || !strings.Contains(string(s), origin) || !strings.Contains(string(s), "app.wayline.verge.chrome") {
			t.Fatalf("installer mismatch: %s", script)
		}
	}
}
