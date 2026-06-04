//go:build ignore
// +build ignore

package main

import (
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"os"
	"strings"

	fhttp "github.com/bogdanfinn/fhttp"
	tls_client "github.com/bogdanfinn/tls-client"
	"github.com/bogdanfinn/tls-client/profiles"
)

type DiscoverConfig struct {
	UpstreamURL string `json:"upstream_url"`
	Origin      string `json:"origin"`
	UserAgent   string `json:"user_agent"`
	Cookies     string `json:"cookies"`
}

func getCookieVal(cookieStr, key string) string {
	parts := strings.Split(cookieStr, ";")
	for _, p := range parts {
		p = strings.TrimSpace(p)
		if strings.HasPrefix(p, key+"=") {
			return p[len(key)+1:]
		}
	}
	return ""
}

func main() {
	log.Println("🔍 [DISCOVER] Membaca config.json...")

	data, err := os.ReadFile("config.json")
	if err != nil {
		log.Fatalf("Gagal baca config: %v", err)
	}

	var cfg DiscoverConfig
	if err := json.Unmarshal(data, &cfg); err != nil {
		log.Fatalf("Gagal parse config: %v", err)
	}

	refreshToken := getCookieVal(cfg.Cookies, "trade_refresh_token")
	accessToken := getCookieVal(cfg.Cookies, "trade_access_token")
	hashedEmail := getCookieVal(cfg.Cookies, "trade_hashed_email")
	deviceSig := ""

	// Decode JWT to get device_signature
	jwtParts := strings.Split(accessToken, ".")
	if len(jwtParts) >= 2 {
		payloadB64 := jwtParts[1]
		if l := len(payloadB64) % 4; l > 0 {
			payloadB64 += strings.Repeat("=", 4-l)
		}
		decoded, err := base64.URLEncoding.DecodeString(payloadB64)
		if err == nil {
			var jwtData map[string]interface{}
			json.Unmarshal(decoded, &jwtData)
			if ds, ok := jwtData["device_signature"].(string); ok {
				deviceSig = ds
			}
		}
	}

	if refreshToken == "" {
		log.Fatal("❌ trade_refresh_token tidak ditemukan di cookies!")
	}

	log.Printf("🔑 Refresh Token (len: %d)", len(refreshToken))
	log.Printf("🔑 Access Token (len: %d)", len(accessToken))
	log.Printf("🔑 Device Signature: %s", deviceSig)

	// Create TLS-Client yang mimik Chrome 133
	jar := tls_client.NewCookieJar()
	options := []tls_client.HttpClientOption{
		tls_client.WithTimeoutSeconds(15),
		tls_client.WithClientProfile(profiles.Chrome_133),
		tls_client.WithCookieJar(jar),
		tls_client.WithNotFollowRedirects(),
	}

	client, err := tls_client.NewHttpClient(tls_client.NewNoopLogger(), options...)
	if err != nil {
		log.Fatalf("Gagal membuat TLS client: %v", err)
	}

	// ====== PHASE 1: Test Priming (GET account) ======
	log.Println("\n" + strings.Repeat("=", 60))
	log.Println("📡 PHASE 1: Test Priming GET Request via TLS-Client")
	log.Println(strings.Repeat("=", 60))

	primingURL := "https://ht2.ajaib.co.id/api/v1/stock-regular/account"
	req, _ := fhttp.NewRequest(fhttp.MethodGet, primingURL, nil)
	req.Header = fhttp.Header{
		"authorization":      {"jwt " + accessToken},
		"user-agent":         {cfg.UserAgent},
		"origin":             {cfg.Origin},
		"referer":            {"https://trade.ajaib.co.id/"},
		"x-app-mode":         {"PRO"},
		"x-device-name":      {"Web Chrome 148.0 (Linux)"},
		"x-device-signature": {deviceSig},
		"x-ht-ver-id":        {hashedEmail},
		"x-platform":         {"WEB"},
		"x-product":          {"stock-mf"},
		"accept":             {"application/json, text/plain, */*"},
		"accept-language":    {"id"},
		"cookie":             {cfg.Cookies},
		fhttp.HeaderOrderKey: {
			"accept",
			"accept-language",
			"authorization",
			"cookie",
			"origin",
			"referer",
			"user-agent",
			"x-app-mode",
			"x-device-name",
			"x-device-signature",
			"x-ht-ver-id",
			"x-platform",
			"x-product",
		},
	}

	resp, err := client.Do(req)
	if err != nil {
		log.Printf("🔴 Priming GAGAL: %v", err)
	} else {
		body, _ := io.ReadAll(resp.Body)
		resp.Body.Close()
		log.Printf("🟢 Priming Status: %d", resp.StatusCode)
		log.Printf("📄 Response: %.300s", string(body))
	}

	// ====== PHASE 2: Scan Refresh Endpoints ======
	log.Println("\n" + strings.Repeat("=", 60))
	log.Println("📡 PHASE 2: Scanning Refresh Token Endpoints")
	log.Println(strings.Repeat("=", 60))

	endpoints := []string{
		"https://ht2.ajaib.co.id/api/v1/user/refresh-token/",
		"https://ht2.ajaib.co.id/api/v1/token/refresh/",
		"https://ht2.ajaib.co.id/api/v1/auth/refresh/",
		"https://ht2.ajaib.co.id/api/v1/auth/token/refresh/",
		"https://ht2.ajaib.co.id/api/v2/token/refresh",
		"https://ht2.ajaib.co.id/api/v2/auth/token/refresh/",
		"https://ht2.ajaib.co.id/api/v2/auth/refresh",
		"https://app.ajaib.co.id/api/v1/user/refresh-token/",
		"https://app.ajaib.co.id/api/v1/token/refresh/",
		"https://app.ajaib.co.id/api/v1/auth/refresh/",
		"https://app.ajaib.co.id/api/v1/auth/token/refresh/",
		"https://trade.ajaib.co.id/api/v1/user/refresh-token/",
		"https://trade.ajaib.co.id/api/v1/token/refresh/",
		"https://trade.ajaib.co.id/api/v1/auth/refresh/",
	}

	type PayloadFormat struct {
		Name string
		Data map[string]string
	}

	payloadFormats := []PayloadFormat{
		{"refresh", map[string]string{"refresh": refreshToken}},
		{"refresh_token", map[string]string{"refresh_token": refreshToken}},
		{"token", map[string]string{"token": refreshToken}},
	}

	for _, ep := range endpoints {
		for _, pf := range payloadFormats {
			payloadBytes, _ := json.Marshal(pf.Data)

			req, _ := fhttp.NewRequest(fhttp.MethodPost, ep, strings.NewReader(string(payloadBytes)))
			req.Header = fhttp.Header{
				"content-type":       {"application/json"},
				"authorization":      {"jwt " + accessToken},
				"user-agent":         {cfg.UserAgent},
				"origin":             {cfg.Origin},
				"referer":            {"https://trade.ajaib.co.id/"},
				"x-app-mode":         {"PRO"},
				"x-device-name":      {"Web Chrome 148.0 (Linux)"},
				"x-device-signature": {deviceSig},
				"x-ht-ver-id":        {hashedEmail},
				"x-platform":         {"WEB"},
				"x-product":          {"stock-mf"},
				"accept":             {"application/json, text/plain, */*"},
				"accept-language":    {"id"},
				"cookie":             {cfg.Cookies},
				fhttp.HeaderOrderKey: {
					"accept",
					"accept-language",
					"authorization",
					"content-type",
					"cookie",
					"origin",
					"referer",
					"user-agent",
					"x-app-mode",
					"x-device-name",
					"x-device-signature",
					"x-ht-ver-id",
					"x-platform",
					"x-product",
				},
			}

			resp, err := client.Do(req)
			if err != nil {
				log.Printf("❌ %s [payload: %s] → ERROR: %v", ep, pf.Name, err)
				continue
			}

			body, _ := io.ReadAll(resp.Body)
			resp.Body.Close()

			// Highlight successful or interesting responses
			icon := "⚪"
			if resp.StatusCode == 200 {
				icon = "🟢🟢🟢 FOUND!"
			} else if resp.StatusCode == 400 || resp.StatusCode == 401 {
				icon = "🟡" // Menarik - endpoint exists but auth issue
			} else if resp.StatusCode == 403 {
				icon = "🔴" // Cloudflare block
			} else if resp.StatusCode == 404 {
				icon = "⚫" // Not found
			}

			bodyPreview := string(body)
			if len(bodyPreview) > 200 {
				bodyPreview = bodyPreview[:200] + "..."
			}
			// Remove newlines for cleaner log
			bodyPreview = strings.ReplaceAll(bodyPreview, "\n", " ")

			log.Printf("%s [%d] %s [payload: %s] → %s", icon, resp.StatusCode, ep, pf.Name, bodyPreview)
		}
		fmt.Println() // Separator between endpoints
	}

	// ====== PHASE 3: Try with Bearer auth ======
	log.Println("\n" + strings.Repeat("=", 60))
	log.Println("📡 PHASE 3: Try Bearer Auth + Refresh in Authorization")
	log.Println(strings.Repeat("=", 60))

	bearerEndpoints := []string{
		"https://ht2.ajaib.co.id/api/v1/user/refresh-token/",
		"https://ht2.ajaib.co.id/api/v1/token/refresh/",
		"https://app.ajaib.co.id/api/v1/user/refresh-token/",
		"https://app.ajaib.co.id/api/v1/token/refresh/",
	}

	for _, ep := range bearerEndpoints {
		req, _ := fhttp.NewRequest(fhttp.MethodPost, ep, strings.NewReader("{}"))
		req.Header = fhttp.Header{
			"content-type":       {"application/json"},
			"authorization":      {"Bearer " + refreshToken},
			"user-agent":         {cfg.UserAgent},
			"origin":             {cfg.Origin},
			"referer":            {"https://trade.ajaib.co.id/"},
			"x-device-signature": {deviceSig},
			"x-platform":         {"WEB"},
			"accept":             {"application/json, text/plain, */*"},
			"cookie":             {cfg.Cookies},
			fhttp.HeaderOrderKey: {
				"accept",
				"authorization",
				"content-type",
				"cookie",
				"origin",
				"referer",
				"user-agent",
				"x-device-signature",
				"x-platform",
			},
		}

		resp, err := client.Do(req)
		if err != nil {
			log.Printf("❌ %s [Bearer] → ERROR: %v", ep, err)
			continue
		}

		body, _ := io.ReadAll(resp.Body)
		resp.Body.Close()

		icon := "⚪"
		if resp.StatusCode == 200 {
			icon = "🟢🟢🟢 FOUND!"
		} else if resp.StatusCode == 400 || resp.StatusCode == 401 {
			icon = "🟡"
		} else if resp.StatusCode == 403 {
			icon = "🔴"
		} else if resp.StatusCode == 404 {
			icon = "⚫"
		}

		bodyPreview := string(body)
		if len(bodyPreview) > 200 {
			bodyPreview = bodyPreview[:200] + "..."
		}
		bodyPreview = strings.ReplaceAll(bodyPreview, "\n", " ")

		log.Printf("%s [%d] %s [Bearer auth] → %s", icon, resp.StatusCode, ep, bodyPreview)
	}

	log.Println("\n" + strings.Repeat("=", 60))
	log.Println("✅ Scan selesai! Cek hasil di atas.")
	log.Println("Legend: 🟢=200 OK  🟡=400/401 (endpoint exists!)  🔴=403 CF  ⚫=404  ⚪=other")
	log.Println(strings.Repeat("=", 60))
}
