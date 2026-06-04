package main

import (
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/http/cookiejar"
	"net/url"
	"os"
	"os/exec"
	"strings"
	"time"

	"github.com/gorilla/websocket"
)

type Config struct {
	UpstreamURL string `json:"upstream_url"`
	Origin      string `json:"origin"`
	UserAgent   string `json:"user_agent"`
	Cookies     string `json:"cookies"`
}

func getCookieValue(cookieStr, key string) string {
	parts := strings.Split(cookieStr, ";")
	for _, p := range parts {
		p = strings.TrimSpace(p)
		if strings.HasPrefix(p, key+"=") {
			return p[len(key)+1:]
		}
	}
	return ""
}

type JWTPayload struct {
	Sub             interface{} `json:"sub"`
	DeviceSignature string      `json:"device_signature"`
}

func decodeJWT(token string) *JWTPayload {
	parts := strings.Split(token, ".")
	if len(parts) < 2 {
		return nil
	}

	payloadStr := parts[1]
	if l := len(payloadStr) % 4; l > 0 {
		payloadStr += strings.Repeat("=", 4-l)
	}

	decoded, err := base64.URLEncoding.DecodeString(payloadStr)
	if err != nil {
		decoded, err = base64.StdEncoding.DecodeString(payloadStr)
		if err != nil {
			return nil
		}
	}

	var payload JWTPayload
	if err := json.Unmarshal(decoded, &payload); err != nil {
		return nil
	}

	return &payload
}

func main() {
	log.Println("🔍 [DEBUG] Membaca config.json...")
	data, err := os.ReadFile("config.json")
	if err != nil {
		// Coba folder parent jika dijalankan dari subfolder debug
		data, err = os.ReadFile("../config.json")
		if err != nil {
			log.Fatalf("Gagal membaca config (di ./config.json maupun ../config.json): %v", err)
		}
	}

	var cfg Config
	if err := json.Unmarshal(data, &cfg); err != nil {
		log.Fatalf("Gagal parse config: %v", err)
	}

	// 1. Ekstrak data dari Cookies secara otomatis
	accessToken := getCookieValue(cfg.Cookies, "trade_access_token")
	hashedEmail := getCookieValue(cfg.Cookies, "trade_hashed_email")

	if accessToken == "" {
		log.Fatal("🔴 trade_access_token tidak ditemukan di Cookies!")
	}

	jwtData := decodeJWT(accessToken)
	if jwtData == nil {
		log.Fatal("🔴 Gagal mendekode trade_access_token JWT!")
	}

	var userID int64
	switch v := jwtData.Sub.(type) {
	case string:
		fmt.Sscanf(v, "%d", &userID)
	case float64:
		userID = int64(v)
	}

	log.Printf("👤 [DEBUG] User ID: %d", userID)
	log.Printf("🔑 [DEBUG] Device Signature: %s", jwtData.DeviceSignature)
	log.Printf("📧 [DEBUG] Hashed Email (Ver ID): %s", hashedEmail)

	// 2. Inisialisasi CookieJar
	jar, _ := cookiejar.New(nil)
	u, _ := url.Parse("https://trade.ajaib.co.id")
	uHT, _ := url.Parse("https://ht2.ajaib.co.id")

	// Parse cookie awal
	var cookiesList []*http.Cookie
	parts := strings.Split(cfg.Cookies, ";")
	for _, p := range parts {
		p = strings.TrimSpace(p)
		if p == "" {
			continue
		}
		eqIdx := strings.Index(p, "=")
		if eqIdx > 0 {
			name := p[:eqIdx]
			val := p[eqIdx+1:]
			cookie := &http.Cookie{
				Name:  name,
				Value: val,
			}
			cookiesList = append(cookiesList, cookie)
		}
	}
	jar.SetCookies(u, cookiesList)
	jar.SetCookies(uHT, cookiesList)

	// 3. GET ke https://ht2.ajaib.co.id/api/v1/stock-regular/account menggunakan curl untuk melewati proteksi Cloudflare WAF
	log.Println("🌐 [DEBUG] Langkah 1: GET ke https://ht2.ajaib.co.id/api/v1/stock-regular/account menggunakan curl...")
	curlArgs := []string{
		"-i", "-s",
		"https://ht2.ajaib.co.id/api/v1/stock-regular/account",
		"-H", "Authorization: jwt " + accessToken,
		"-H", "User-Agent: " + cfg.UserAgent,
		"-H", "Origin: " + cfg.Origin,
		"-H", "Referer: https://trade.ajaib.co.id/",
		"-H", "x-app-mode: PRO",
		"-H", "x-device-name: Web Chrome 148.0 (Linux)",
		"-H", "x-device-signature: " + jwtData.DeviceSignature,
		"-H", "x-ht-ver-id: " + hashedEmail,
		"-H", "x-platform: WEB",
		"-H", "x-product: stock-mf",
		"-H", "Accept: application/json, text/plain, */*",
		"-H", "Accept-Language: id",
		"-H", `sec-ch-ua: "Chromium";v="148", "Google Chrome";v="148", "Not/A)Brand";v="99"`,
		"-H", "sec-ch-ua-mobile: ?1",
		"-H", `sec-ch-ua-platform: "Android"`,
		"-H", "sec-fetch-dest: empty",
		"-H", "sec-fetch-mode: cors",
		"-H", "sec-fetch-site: same-site",
	}

	cmd := exec.Command("curl", curlArgs...)
	curlOut, err := cmd.Output()
	if err != nil {
		log.Fatalf("🔴 Eksekusi curl gagal: %v", err)
	}

	// Pisahkan header dan body
	partsOut := strings.Split(string(curlOut), "\r\n\r\n")
	if len(partsOut) < 2 {
		partsOut = strings.Split(string(curlOut), "\n\n")
	}
	if len(partsOut) < 2 {
		log.Fatalf("🔴 Response dari curl tidak valid")
	}

	headerPart := partsOut[0]
	bodyPart := strings.Join(partsOut[1:], "\n\n")

	log.Printf("🌐 [DEBUG] API Response: %s", bodyPart)

	// Ambil status code dari header
	statusCode := 0
	lines := strings.Split(headerPart, "\n")
	if len(lines) > 0 {
		statusLine := strings.TrimSpace(lines[0])
		parts := strings.Split(statusLine, " ")
		if len(parts) >= 2 {
			fmt.Sscanf(parts[1], "%d", &statusCode)
		}
	}
	log.Printf("🌐 [DEBUG] API Status (via Curl): %d", statusCode)

	if statusCode != 200 {
		log.Fatalf("🔴 Gagal mengautentikasi sesi di API ht2.ajaib.co.id! Status: %d", statusCode)
	}

	// Parse cookie baru dari Set-Cookie headers
	for _, line := range lines {
		line = strings.TrimSpace(line)
		if strings.HasPrefix(strings.ToLower(line), "set-cookie:") {
			cookieVal := strings.TrimSpace(line[len("set-cookie:"):])
			semiIdx := strings.Index(cookieVal, ";")
			var mainCookie string
			if semiIdx > 0 {
				mainCookie = cookieVal[:semiIdx]
			} else {
				mainCookie = cookieVal
			}
			eqIdx := strings.Index(mainCookie, "=")
			if eqIdx > 0 {
				name := strings.TrimSpace(mainCookie[:eqIdx])
				val := strings.TrimSpace(mainCookie[eqIdx+1:])
				cookie := &http.Cookie{
					Name:  name,
					Value: val,
				}
				jar.SetCookies(u, []*http.Cookie{cookie})
				jar.SetCookies(uHT, []*http.Cookie{cookie})
			}
		}
	}

	// Ambil cookie terbaru
	updatedCookies := jar.Cookies(u)
	var cookieStrings []string
	for _, c := range updatedCookies {
		cookieStrings = append(cookieStrings, fmt.Sprintf("%s=%s", c.Name, c.Value))
	}
	newCookieHeader := strings.Join(cookieStrings, "; ")

	// 4. Dial WebSocket
	log.Printf("🔌 [DEBUG] Langkah 2: Dial WebSocket ke %s...", cfg.UpstreamURL)
	headers := make(http.Header)
	headers.Set("User-Agent", cfg.UserAgent)
	headers.Set("Origin", cfg.Origin)
	headers.Set("Cookie", newCookieHeader)
	headers.Set("Pragma", "no-cache")
	headers.Set("Cache-Control", "no-cache")
	headers.Set("Accept-Language", "id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7")
	headers.Set("Sec-Ch-Ua", `"Chromium";v="148", "Google Chrome";v="148", "Not/A)Brand";v="99"`)
	headers.Set("Sec-Ch-Ua-Mobile", "?1")
	headers.Set("Sec-Ch-Ua-Platform", `"Android"`)
	headers.Set("Sec-Fetch-Site", "same-origin")
	headers.Set("Sec-Fetch-Mode", "websocket")
	headers.Set("Sec-Fetch-Dest", "websocket")

	dialer := websocket.Dialer{
		HandshakeTimeout:  10 * time.Second,
		EnableCompression: true,
		Jar:               jar,
	}

	conn, wsResp, err := dialer.Dial(cfg.UpstreamURL, headers)
	if err != nil {
		log.Printf("🔴 [DEBUG] Dial gagal: %v", err)
		if wsResp != nil {
			wsBody, _ := io.ReadAll(wsResp.Body)
			log.Printf("🔴 [DEBUG] Body: %s", string(wsBody))
		}
		return
	}
	defer conn.Close()

	log.Println("🟢 [DEBUG] Handshake berhasil! Mengirim subscription payload...")

	// Kirim payload subscription yang benar
	subPayload := map[string]interface{}{
		"id":           userID,
		"method":       "SUBSCRIBE",
		"stream":       "ORDER_BOOK_CUSTOM",
		"streamObject": "BBCA",
	}
	subBytes, _ := json.Marshal(subPayload)
	err = conn.WriteMessage(websocket.TextMessage, subBytes)
	if err != nil {
		log.Fatalf("🔴 [DEBUG] Gagal mengirim payload: %v", err)
	}
	log.Printf("➡️ [DEBUG] Sent: %s", string(subBytes))

	// Jalankan reader loop
	done := make(chan bool)
	go func() {
		defer close(done)
		for {
			msgType, payload, err := conn.ReadMessage()
			if err != nil {
				log.Printf("❌ [DEBUG] ReadMessage error: %v", err)
				return
			}
			log.Printf("📥 [DEBUG] Terima pesan (Type %d, %d bytes): %s", msgType, len(payload), string(payload))
		}
	}()

	// Tunggu 30 detik lalu keluar
	select {
	case <-done:
		log.Println("ℹ️ [DEBUG] Reader loop selesai.")
	case <-time.After(30 * time.Second):
		log.Println("ℹ️ [DEBUG] Timeout 30 detik selesai. Menutup koneksi.")
	}
}
