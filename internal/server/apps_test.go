package server

import (
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"strings"
	"testing"
)

// The whole app flow: admin creates an app, the app gets a token, the token
// reaches only its scopes, never the admin API, and stops when disabled or when
// the secret is rotated.
func TestAppAPI(t *testing.T) {
	_, ts := newTestServer(t)
	admin := newClient(t, ts.URL)
	if code, _ := admin.do("POST", "/api/auth/login", map[string]string{"email": "admin@example.com", "password": "admin-pass-1"}); code != 200 {
		t.Fatalf("login: %d", code)
	}
	code, out := admin.do("POST", "/api/admin/apps", map[string]any{"name": "bot", "scopes": []string{"library:read", "nope"}})
	if code != 201 {
		t.Fatalf("create app: %d %v", code, out)
	}
	app := out["app"].(map[string]any)
	clientID, secret, appID := app["clientId"].(string), out["clientSecret"].(string), app["id"].(string)
	if sc := app["scopes"].([]any); len(sc) != 1 || sc[0] != "library:read" {
		t.Fatalf("scopes not cleaned: %v", sc)
	}

	token := func(form url.Values) (int, map[string]any) {
		res, err := http.PostForm(ts.URL+"/api/oauth/token", form)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		raw, _ := io.ReadAll(res.Body)
		var m map[string]any
		json.Unmarshal(raw, &m)
		return res.StatusCode, m
	}
	if c, m := token(url.Values{"grant_type": {"client_credentials"}, "client_id": {clientID}, "client_secret": {"wrong"}}); c != 401 || m["error"] != "invalid_client" {
		t.Fatalf("wrong secret: %d %v", c, m)
	}
	if c, m := token(url.Values{"grant_type": {"client_credentials"}, "client_id": {clientID}, "client_secret": {secret}, "scope": {"download"}}); c != 400 || m["error"] != "invalid_scope" {
		t.Fatalf("scope not granted: %d %v", c, m)
	}
	c, m := token(url.Values{"grant_type": {"client_credentials"}, "client_id": {clientID}, "client_secret": {secret}})
	if c != 200 || m["token_type"] != "Bearer" || m["scope"] != "library:read" {
		t.Fatalf("token: %d %v", c, m)
	}
	tok := m["access_token"].(string)

	call := func(method, path, bearer string) int {
		req, _ := http.NewRequest(method, ts.URL+path, strings.NewReader("{}"))
		req.Header.Set("Authorization", "Bearer "+bearer)
		req.Header.Set("Content-Type", "application/json")
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		return res.StatusCode
	}
	if c := call("GET", "/api/tracks", tok); c != 200 {
		t.Fatalf("library:read route: %d", c)
	}
	if c := call("POST", "/api/downloads", tok); c != 403 {
		t.Fatalf("download without scope: %d", c)
	}
	if c := call("GET", "/api/admin/users", tok); c != 403 {
		t.Fatalf("admin route with app token: %d", c)
	}
	if c := call("GET", "/api/settings", tok); c != 403 {
		t.Fatalf("route outside every scope: %d", c)
	}
	if c := call("GET", "/api/tracks", "riiat_bogus"); c != 401 {
		t.Fatalf("bad token: %d", c)
	}

	// Disabling the app stops its tokens at once.
	if code, _ := admin.do("PATCH", "/api/admin/apps/"+appID, map[string]any{"disabled": true}); code != 200 {
		t.Fatalf("disable: %d", code)
	}
	if c := call("GET", "/api/tracks", tok); c != 401 {
		t.Fatalf("token of a disabled app: %d", c)
	}
	if c, _ := token(url.Values{"grant_type": {"client_credentials"}, "client_id": {clientID}, "client_secret": {secret}}); c != 401 {
		t.Fatalf("token for a disabled app: %d", c)
	}

	// Rotating the secret: the old one stops working.
	admin.do("PATCH", "/api/admin/apps/"+appID, map[string]any{"disabled": false})
	code, out = admin.do("POST", "/api/admin/apps/"+appID+"/secret", nil)
	if code != 200 {
		t.Fatalf("rotate: %d", code)
	}
	if c, _ := token(url.Values{"grant_type": {"client_credentials"}, "client_id": {clientID}, "client_secret": {secret}}); c != 401 {
		t.Fatalf("old secret after rotate: %d", c)
	}
	// HTTP Basic works too.
	req, _ := http.NewRequest("POST", ts.URL+"/api/oauth/token", strings.NewReader("grant_type=client_credentials"))
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	req.SetBasicAuth(clientID, out["clientSecret"].(string))
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if res.StatusCode != 200 {
		t.Fatalf("basic auth: %d", res.StatusCode)
	}

	// Personal API tokens are no longer issued; agent tokens still are.
	if code, _ := admin.do("POST", "/api/tokens", map[string]string{"kind": "api"}); code != 400 {
		t.Fatalf("personal api token: %d", code)
	}
}

// Every route an app scope grants must be a documented route (so the scope
// table can't silently point at a path that was renamed).
func TestAppScopesMatchRoutes(t *testing.T) {
	docs := map[string]bool{}
	for _, d := range apiDocs {
		docs[d.Method+" "+d.Path] = true
	}
	for pattern, scope := range appRouteScopes {
		if !docs[pattern] {
			t.Errorf("scope %s grants %q, which is not a documented route", scope, pattern)
		}
		if _, ok := appScopes[scope]; !ok {
			t.Errorf("%q uses unknown scope %q", pattern, scope)
		}
	}
}
