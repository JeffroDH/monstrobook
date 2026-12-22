package server

import (
	"bytes"
	"html"
	"io"
	"io/fs"
	"mime"
	"net/http"
	"path"
	"strconv"
	"strings"
	"time"
)

// maxInjectHTML is how much proxied web-client HTML we will buffer to insert
// the Audible script. Larger documents are served unchanged.
const maxInjectHTML = 4 << 20

// audibleUIScriptTag is the tag inserted into web-client HTML. routerBase is
// the configured ROUTER_BASE_PATH ("" or "/audiobookshelf").
func audibleUIScriptTag(routerBase string) string {
	base := strings.TrimRight(strings.TrimSpace(routerBase), "/")
	src := html.EscapeString(base + "/audible/ui-inject.js")
	return `<script src="` + src + `" defer></script>`
}

func htmlFile(name string) bool {
	switch strings.ToLower(path.Ext(name)) {
	case ".html", ".htm":
		return true
	default:
		return false
	}
}

func htmlMediaType(contentType string) bool {
	mt, _, err := mime.ParseMediaType(contentType)
	return err == nil && mt == "text/html"
}

// injectAudibleScript inserts tag into an HTML document. A document that
// already references the script is returned unchanged.
func injectAudibleScript(body []byte, tag string) []byte {
	if tag == "" || bytes.Contains(body, []byte("/audible/ui-inject.js")) {
		return body
	}
	tagBytes := []byte(tag)
	lower := bytes.ToLower(body)
	if i := bytes.Index(lower, []byte("</head>")); i >= 0 {
		return join3(body[:i], tagBytes, body[i:])
	}
	if i := bytes.Index(lower, []byte("</body>")); i >= 0 {
		return join3(body[:i], tagBytes, body[i:])
	}
	out := make([]byte, 0, len(body)+len(tagBytes))
	out = append(out, body...)
	out = append(out, tagBytes...)
	return out
}

func join3(a, b, c []byte) []byte {
	out := make([]byte, 0, len(a)+len(b)+len(c))
	out = append(out, a...)
	out = append(out, b...)
	out = append(out, c...)
	return out
}

// serveHTMLFile rewrites a web-client HTML file so the Audible script is
// present, then serves it with a Content-Length that matches the rewritten
// body (including HEAD).
func serveHTMLFile(w http.ResponseWriter, r *http.Request, info fs.FileInfo, file io.Reader, routerBase string) bool {
	data, err := io.ReadAll(file)
	if err != nil {
		return false
	}
	body := injectAudibleScript(data, audibleUIScriptTag(routerBase))
	w.Header().Set("Cache-Control", "no-cache")
	// A zero modtime omits Last-Modified so a browser that cached the
	// pre-injection document cannot 304 forever on the original mtime.
	http.ServeContent(w, r, info.Name(), time.Time{}, bytes.NewReader(body))
	return true
}

// injectClientHTML buffers text/html GET responses from the proxied web
// client and inserts the Audible script. JSON, assets, /api, and non-HTML
// responses are written through unchanged. The caller only wraps the web
// client, so API and /audible routes never reach it.
func injectClientHTML(next http.Handler, routerBase string) http.Handler {
	tag := audibleUIScriptTag(routerBase)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			next.ServeHTTP(w, r)
			return
		}
		capw := &htmlCapture{ResponseWriter: w}
		next.ServeHTTP(capw, r)
		capw.finish(tag)
	})
}

// htmlCapture holds a text/html body until the handler returns so
// Content-Length can be set to the injected size.
type htmlCapture struct {
	http.ResponseWriter
	status  int
	decided bool
	capture bool
	buf     bytes.Buffer
}

func (c *htmlCapture) WriteHeader(code int) {
	if c.decided {
		return
	}
	c.status = code
	c.decided = true
	if code == http.StatusOK && htmlMediaType(c.Header().Get("Content-Type")) && c.Header().Get("Content-Encoding") == "" {
		c.capture = true
		return
	}
	c.ResponseWriter.WriteHeader(code)
}

func (c *htmlCapture) Write(p []byte) (int, error) {
	if !c.decided {
		c.WriteHeader(http.StatusOK)
	}
	if !c.capture {
		return c.ResponseWriter.Write(p)
	}
	if c.buf.Len()+len(p) > maxInjectHTML {
		c.abandon(p)
		return len(p), nil
	}
	_, _ = c.buf.Write(p)
	return len(p), nil
}

func (c *htmlCapture) Flush() {
	if c.capture || !c.decided {
		return
	}
	if f, ok := c.ResponseWriter.(http.Flusher); ok {
		f.Flush()
	}
}

// abandon serves the original bytes when the document is too large to rewrite.
func (c *htmlCapture) abandon(rest []byte) {
	c.capture = false
	c.ResponseWriter.WriteHeader(c.status)
	if c.buf.Len() > 0 {
		_, _ = c.ResponseWriter.Write(c.buf.Bytes())
		c.buf.Reset()
	}
	if len(rest) > 0 {
		_, _ = c.ResponseWriter.Write(rest)
	}
}

func (c *htmlCapture) finish(tag string) {
	if !c.capture {
		return
	}
	body := injectAudibleScript(c.buf.Bytes(), tag)
	h := c.Header()
	h.Set("Content-Length", strconv.Itoa(len(body)))
	h.Del("Transfer-Encoding")
	h.Set("Cache-Control", "no-cache")
	c.ResponseWriter.WriteHeader(c.status)
	_, _ = c.ResponseWriter.Write(body)
}
