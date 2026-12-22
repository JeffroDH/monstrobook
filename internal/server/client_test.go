package server

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"testing/fstest"

	"monstrobook/internal/testassert"
	"monstrobook/internal/webui"
)

func TestClientHandlerFallbackAndOverride(t *testing.T) {
	orig := webui.FS
	t.Cleanup(func() { webui.FS = orig })

	webui.FS = fstest.MapFS{
		"index.html": {Data: []byte("<html>embedded</html>")},
		"app.js":     {Data: []byte("console.log('embedded')")},
	}
	embeddedHTML := "<html>embedded</html>" + audibleUIScriptTag("")

	// Nonexistent disk root falls back to embedded UI.
	h := clientHandler(filepath.Join(t.TempDir(), "does-not-exist"), "")

	for _, tc := range []struct {
		path string
		want int
		body string
	}{
		{"/", http.StatusOK, embeddedHTML},
		{"/library/abc", http.StatusOK, embeddedHTML},
		{"/app.js", http.StatusOK, "console.log('embedded')"},
		{"/missing.js", http.StatusNotFound, ""},
	} {
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, tc.path, nil))
		testassert.RequireStatus(t, rec, tc.want, "GET %s", tc.path)
		if tc.body != "" && rec.Body.String() != tc.body {
			t.Fatalf("GET %s: body %q, want %q", tc.path, rec.Body.String(), tc.body)
		}
	}

	// Existing disk directory overrides embedded UI.
	dir := t.TempDir()
	testassert.NoError(t, os.WriteFile(filepath.Join(dir, "index.html"), []byte("<html>disk</html>"), 0o600))
	rec := httptest.NewRecorder()
	clientHandler(dir, "").ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/", nil))
	if rec.Code != http.StatusOK || rec.Body.String() != "<html>disk</html>"+audibleUIScriptTag("") {
		t.Fatalf("disk override: status %d body %q", rec.Code, rec.Body.String())
	}

	// Nil embedded FS + nonexistent root serves 404.
	webui.FS = nil
	rec = httptest.NewRecorder()
	clientHandler("", "").ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/", nil))
	testassert.RequireStatus(t, rec, http.StatusNotFound, "empty clientHandler")
}

func TestClientHandlerLegacyV3FeedLinks(t *testing.T) {
	files := fstest.MapFS{
		"index.html": {Data: []byte("<html>vue</html>")},
	}
	direct := clientHandlerFS(files, "")
	withBase := basePath("/audiobookshelf")(cleanPath(clientHandlerFS(files, "/audiobookshelf")))

	for _, tc := range []struct {
		name     string
		handler  http.Handler
		method   string
		path     string
		wantCode int
		wantLoc  string
	}{
		{"item without base", direct, http.MethodGet, "/library/lib-1/item/item-1", http.StatusFound, "/item/item-1"},
		{"item HEAD without base", direct, http.MethodHead, "/library/lib-1/item/item-1", http.StatusFound, "/item/item-1"},
		{"collection without base", direct, http.MethodGet, "/library/lib-1/collection/col-1", http.StatusFound, "/collection/col-1"},
		{"item with base", withBase, http.MethodGet, "/audiobookshelf/library/lib-1/item/item-1", http.StatusFound, "/audiobookshelf/item/item-1"},
		{"item with base trailing slash and query", withBase, http.MethodGet, "/audiobookshelf/library/lib-1/item/item-1/?t=10", http.StatusFound, "/audiobookshelf/item/item-1?t=10"},
		{"collection with base", withBase, http.MethodGet, "/audiobookshelf/library/lib-1/collection/col-1", http.StatusFound, "/audiobookshelf/collection/col-1"},
		{"item without base on base-enabled router", withBase, http.MethodGet, "/library/lib-1/item/item-1", http.StatusFound, "/item/item-1"},
		{"bookshelf untouched", withBase, http.MethodGet, "/audiobookshelf/library/lib-1/bookshelf", http.StatusOK, ""},
		{"series untouched", withBase, http.MethodGet, "/audiobookshelf/library/lib-1/series/ser-1", http.StatusOK, ""},
		{"vue item untouched", withBase, http.MethodGet, "/audiobookshelf/item/item-1", http.StatusOK, ""},
		{"POST not redirected", direct, http.MethodPost, "/library/lib-1/item/item-1", http.StatusNotFound, ""},
		{"encoded query and fragment in id", direct, http.MethodGet, "/library/lib-1/item/id%3Ffoo%23bar", http.StatusFound, "/item/id%3Ffoo%23bar"},
		{"protocol-relative path no open redirect (direct)", direct, http.MethodGet, "//evil.com/library/lib-1/item/item-1", http.StatusOK, ""},
		{"protocol-relative path no open redirect (withBase)", withBase, http.MethodGet, "//evil.com/library/lib-1/item/item-1", http.StatusNotFound, ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rec := httptest.NewRecorder()
			tc.handler.ServeHTTP(rec, httptest.NewRequest(tc.method, tc.path, nil))
			testassert.RequireStatus(t, rec, tc.wantCode, "%s %s", tc.method, tc.path)
			if tc.wantLoc != "" {
				if got := rec.Header().Get("Location"); got != tc.wantLoc {
					t.Fatalf("Location = %q, want %q", got, tc.wantLoc)
				}
			} else if loc := rec.Header().Get("Location"); loc != "" {
				t.Fatalf("unexpected Location = %q", loc)
			}
		})
	}
}

func TestClientProxyPreservesForwardedProto(t *testing.T) {
	var gotProto, gotPath string
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotProto = r.Header.Get("X-Forwarded-Proto")
		gotPath = r.URL.Path
		w.WriteHeader(http.StatusOK)
	}))
	defer upstream.Close()

	h := clientProxyHandler(upstream.URL, "/audiobookshelf")

	req := httptest.NewRequest(http.MethodGet, "/login", nil)
	req.Header.Set("X-Forwarded-Proto", "https")
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	testassert.RequireStatus(t, rec, http.StatusOK, "https forwarded")
	if gotProto != "https" || gotPath != "/audiobookshelf/login" {
		t.Fatalf("forwarded proto=%q path=%q, want https /audiobookshelf/login", gotProto, gotPath)
	}

	req2 := httptest.NewRequest(http.MethodGet, "/", nil)
	rec2 := httptest.NewRecorder()
	h.ServeHTTP(rec2, req2)
	testassert.RequireStatus(t, rec2, http.StatusOK, "default http")
	if gotProto != "http" || gotPath != "/audiobookshelf" {
		t.Fatalf("default proto=%q path=%q, want http /audiobookshelf", gotProto, gotPath)
	}
}

func TestAudibleUIScriptInjection(t *testing.T) {
	shell := "<!doctype html><html><head><title>ABS</title></head><body><div id=\"__nuxt\"></div></body></html>"
	files := fstest.MapFS{
		"index.html": {Data: []byte(shell)},
		"app.js":     {Data: []byte("console.log(1)")},
		"data.json":  {Data: []byte(`{"ok":true}`)},
		"note.txt":   {Data: []byte("hello")},
	}
	apiBody := `{"success":true}`
	audiblePage := "<html><body>audible page</body></html>"

	root := http.NewServeMux()
	root.Handle("GET /api/ping", http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Content-Length", strconv.Itoa(len(apiBody)))
		_, _ = w.Write([]byte(apiBody))
	}))
	root.Handle("GET /audible", http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		_, _ = w.Write([]byte(audiblePage))
	}))
	root.Handle("/", clientHandlerFS(files, ""))

	prefixedFiles := clientHandlerFS(files, "/audiobookshelf")
	prefixed := basePath("/audiobookshelf")(cleanPath(prefixedFiles))

	rootTag := audibleUIScriptTag("")
	baseTag := audibleUIScriptTag("/audiobookshelf")

	for _, tc := range []struct {
		name    string
		h       http.Handler
		method  string
		path    string
		status  int
		exact   string
		tag     string
		hasHead bool
	}{
		{"root html", root, http.MethodGet, "/", http.StatusOK, "", rootTag, true},
		{"root spa route", root, http.MethodGet, "/account", http.StatusOK, "", rootTag, true},
		{"root head", root, http.MethodHead, "/", http.StatusOK, "", rootTag, true},
		{"root js", root, http.MethodGet, "/app.js", http.StatusOK, "console.log(1)", "", false},
		{"root json", root, http.MethodGet, "/data.json", http.StatusOK, `{"ok":true}`, "", false},
		{"root text", root, http.MethodGet, "/note.txt", http.StatusOK, "hello", "", false},
		{"api untouched", root, http.MethodGet, "/api/ping", http.StatusOK, apiBody, "", false},
		{"audible page untouched", root, http.MethodGet, "/audible", http.StatusOK, audiblePage, "", false},
		{"prefixed html", prefixed, http.MethodGet, "/audiobookshelf/", http.StatusOK, "", baseTag, true},
		{"prefixed account", prefixed, http.MethodGet, "/audiobookshelf/account", http.StatusOK, "", baseTag, true},
		{"prefixed js", prefixed, http.MethodGet, "/audiobookshelf/app.js", http.StatusOK, "console.log(1)", "", false},
		{"prefixed json untouched", prefixed, http.MethodGet, "/audiobookshelf/data.json", http.StatusOK, `{"ok":true}`, "", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rec := httptest.NewRecorder()
			tc.h.ServeHTTP(rec, httptest.NewRequest(tc.method, tc.path, nil))
			testassert.RequireStatus(t, rec, tc.status, "%s %s", tc.method, tc.path)
			if tc.exact != "" && rec.Body.String() != tc.exact {
				t.Fatalf("body %q, want %q", rec.Body.String(), tc.exact)
			}
			if tc.tag != "" {
				if tc.method == http.MethodHead {
					if rec.Body.Len() != 0 {
						t.Fatalf("HEAD body %q", rec.Body.String())
					}
					wantLen := strconv.Itoa(len(injectAudibleScript([]byte(shell), tc.tag)))
					if rec.Header().Get("Content-Length") != wantLen {
						t.Fatalf("HEAD Content-Length %q, want %s", rec.Header().Get("Content-Length"), wantLen)
					}
					return
				}
				body := rec.Body.String()
				if !strings.Contains(body, tc.tag) {
					t.Fatalf("body missing %s: %q", tc.tag, body)
				}
				if strings.Contains(tc.tag, "/audiobookshelf/") && strings.Contains(body, `src="/audible/ui-inject.js"`) {
					t.Fatalf("prefixed page used the root script URL: %s", body)
				}
				if tc.hasHead {
					head := strings.Index(strings.ToLower(body), "</head>")
					script := strings.Index(body, tc.tag)
					if script < 0 || head < 0 || script > head {
						t.Fatalf("script not inserted before </head>: %s", body)
					}
				}
				if got := rec.Header().Get("Content-Length"); got != strconv.Itoa(len(body)) {
					t.Fatalf("Content-Length %q, body is %d", got, len(body))
				}
				if ct := rec.Header().Get("Content-Type"); !strings.HasPrefix(ct, "text/html") {
					t.Fatalf("content type %q", ct)
				}
			}
			if tc.exact != "" && strings.Contains(rec.Body.String(), "ui-inject.js") {
				t.Fatalf("non-html response was rewritten: %s", rec.Body.String())
			}
		})
	}
}

func TestClientProxyInjectsHTMLOnly(t *testing.T) {
	htmlBody := "<!doctype html><html><head><title>v3</title></head><body>react</body></html>"
	jsBody := "console.log(1)"
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/app.js":
			w.Header().Set("Content-Type", "application/javascript")
			w.Header().Set("Content-Length", strconv.Itoa(len(jsBody)))
			_, _ = w.Write([]byte(jsBody))
		case "/api/ping":
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"success":true}`))
		default:
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			_, _ = w.Write([]byte(htmlBody))
		}
	}))
	defer upstream.Close()

	h := injectClientHTML(clientProxyHandler(upstream.URL, ""), "/audiobookshelf")
	tag := audibleUIScriptTag("/audiobookshelf")

	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/account", nil))
	testassert.RequireStatus(t, rec, http.StatusOK, "proxied html")
	if !strings.Contains(rec.Body.String(), tag) || strings.Index(rec.Body.String(), tag) > strings.Index(strings.ToLower(rec.Body.String()), "</head>") {
		t.Fatalf("proxied html body %q", rec.Body.String())
	}
	if rec.Header().Get("Content-Length") != strconv.Itoa(rec.Body.Len()) {
		t.Fatalf("proxied Content-Length %q body %d", rec.Header().Get("Content-Length"), rec.Body.Len())
	}

	js := httptest.NewRecorder()
	h.ServeHTTP(js, httptest.NewRequest(http.MethodGet, "/app.js", nil))
	testassert.RequireStatus(t, js, http.StatusOK, "proxied js")
	if js.Body.String() != jsBody || js.Header().Get("Content-Length") != strconv.Itoa(len(jsBody)) {
		t.Fatalf("js status body %q len %q", js.Body.String(), js.Header().Get("Content-Length"))
	}

	api := httptest.NewRecorder()
	h.ServeHTTP(api, httptest.NewRequest(http.MethodGet, "/api/ping", nil))
	if api.Body.String() != `{"success":true}` || strings.Contains(api.Body.String(), "ui-inject") {
		t.Fatalf("api body %q", api.Body.String())
	}
}
