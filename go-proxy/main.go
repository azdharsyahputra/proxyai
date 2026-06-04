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
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/gorilla/websocket"
)

// ==================== CONFIG ====================

type Config struct {
	UpstreamURL  string `json:"upstream_url"`
	Origin       string `json:"origin"`
	UserAgent    string `json:"user_agent"`
	Cookies      string `json:"cookies"`
	TelegramBot  string `json:"telegram_bot,omitempty"`
	TelegramChat string `json:"telegram_chat,omitempty"`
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
	Exp             int64       `json:"exp"`
	Iat             int64       `json:"iat"`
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

var (
	configMutex     sync.RWMutex
	configPath      string
	cachedConfig    *Config
	lastTokenUpdate time.Time      // Waktu terakhir token diupdate
	tokenAlertSent  bool           // Apakah alert sudah dikirim untuk token ini
	activeUpstream  *websocket.Conn // Koneksi upstream aktif (untuk reconnect)
	upstreamMutex   sync.Mutex
)

func init() {
	// Dapatkan absolute path untuk config.json
	ex, err := os.Executable()
	var baseDir string
	if err == nil {
		baseDir = filepath.Dir(ex)
	} else {
		baseDir = "."
	}

	// Jika dijalankan lewat go run, gunakan working directory
	cwd, err := os.Getwd()
	if err == nil {
		baseDir = cwd
	}

	configPath = filepath.Join(baseDir, "config.json")
	log.Printf("⚙️ [CONFIG] Menggunakan path config: %s", configPath)
}

func loadConfig() (*Config, error) {
	configMutex.Lock()
	defer configMutex.Unlock()

	data, err := os.ReadFile(configPath)
	if err != nil {
		return nil, fmt.Errorf("gagal membaca config file: %w", err)
	}

	var cfg Config
	if err := json.Unmarshal(data, &cfg); err != nil {
		return nil, fmt.Errorf("gagal unmarshal config: %w", err)
	}

	cachedConfig = &cfg
	return cachedConfig, nil
}

func getCachedConfig() *Config {
	configMutex.RLock()
	defer configMutex.RUnlock()
	return cachedConfig
}

func saveConfig(cfg *Config) error {
	configMutex.Lock()
	defer configMutex.Unlock()

	data, err := json.MarshalIndent(cfg, "", "  ")
	if err != nil {
		return fmt.Errorf("gagal marshal config: %w", err)
	}

	if err := os.WriteFile(configPath, data, 0644); err != nil {
		return fmt.Errorf("gagal menulis config file: %w", err)
	}

	cachedConfig = cfg
	return nil
}

// ==================== TELEGRAM ALERTING ====================

func sendTelegramAlert(message string) {
	cfg := getCachedConfig()
	if cfg == nil || cfg.TelegramBot == "" || cfg.TelegramChat == "" {
		return
	}

	apiURL := fmt.Sprintf("https://api.telegram.org/bot%s/sendMessage", cfg.TelegramBot)

	payload := map[string]string{
		"chat_id":    cfg.TelegramChat,
		"text":       "🤖 Ajaib Proxy Alert\n\n" + message,
		"parse_mode": "Markdown",
	}

	payloadBytes, _ := json.Marshal(payload)

	resp, err := http.Post(apiURL, "application/json", strings.NewReader(string(payloadBytes)))
	if err != nil {
		log.Printf("⚠️ [TELEGRAM] Gagal mengirim alert: %v", err)
		return
	}
	defer resp.Body.Close()

	if resp.StatusCode == 200 {
		log.Printf("📨 [TELEGRAM] Alert terkirim: %s", message)
	} else {
		body, _ := io.ReadAll(resp.Body)
		log.Printf("⚠️ [TELEGRAM] Gagal (status %d): %s", resp.StatusCode, string(body))
	}
}

// ==================== TOKEN MONITORING ====================

func getTokenExpiry() (expiresAt time.Time, timeLeft time.Duration, isExpired bool) {
	cfg := getCachedConfig()
	if cfg == nil {
		return time.Time{}, 0, true
	}

	accessToken := getCookieValue(cfg.Cookies, "trade_access_token")
	if accessToken == "" {
		return time.Time{}, 0, true
	}

	jwt := decodeJWT(accessToken)
	if jwt == nil {
		return time.Time{}, 0, true
	}

	expiresAt = time.Unix(jwt.Exp, 0)
	timeLeft = time.Until(expiresAt)
	isExpired = timeLeft <= 0

	return expiresAt, timeLeft, isExpired
}

func startTokenMonitor() {
	log.Println("👁️ [MONITOR] Memulai monitoring token expiry...")
	ticker := time.NewTicker(30 * time.Second)
	go func() {
		for range ticker.C {
			checkTokenHealth()
		}
	}()
}

func checkTokenHealth() {
	expiresAt, timeLeft, isExpired := getTokenExpiry()

	if isExpired {
		if !tokenAlertSent {
			tokenAlertSent = true
			msg := fmt.Sprintf("⚠️ *Token EXPIRED!*\nExpired at: `%s`\nPush token baru dari browser Anda segera!", expiresAt.Format("15:04:05 WIB"))
			log.Printf("🔴 [MONITOR] %s", msg)
			sendTelegramAlert(msg)
		}
		return
	}

	// Reset alert flag jika token masih valid
	if timeLeft > 5*time.Minute {
		tokenAlertSent = false
	}

	// Alert jika token akan expire dalam 5 menit
	if timeLeft <= 5*time.Minute && timeLeft > 0 && !tokenAlertSent {
		tokenAlertSent = true
		msg := fmt.Sprintf("⏰ *Token akan expire dalam %.0f menit!*\nExpire at: `%s`\nPastikan Tampermonkey aktif di browser Anda.", timeLeft.Minutes(), expiresAt.Format("15:04:05 WIB"))
		log.Printf("🟡 [MONITOR] %s", msg)
		sendTelegramAlert(msg)
	}

	// Log status setiap check
	if int(timeLeft.Seconds())%300 < 30 { // Log setiap ~5 menit
		log.Printf("👁️ [MONITOR] Token OK - Expires in: %.1f min (at %s)", timeLeft.Minutes(), expiresAt.Format("15:04:05"))
	}
}

// ==================== WEBSOCKET PROXY ====================

var upgrader = websocket.Upgrader{
	ReadBufferSize:  8192,
	WriteBufferSize: 8192,
	CheckOrigin: func(r *http.Request) bool {
		// Izinkan semua origin untuk local testing/development proxy
		return true
	},
}

func handleWebSocketProxy(w http.ResponseWriter, r *http.Request) {
	log.Printf("📥 [WS] Menerima koneksi baru dari %s", r.RemoteAddr)

	// Reload config untuk memastikan token/cookie paling update digunakan
	cfg, err := loadConfig()
	if err != nil {
		log.Printf("🔴 [CONFIG] Gagal memuat config: %v", err)
		http.Error(w, "Internal Server Error: Gagal membaca config", http.StatusInternalServerError)
		return
	}

	// Upgrade client connection
	clientConn, err := upgrader.Upgrade(w, r, nil)
	if err != nil {
		log.Printf("🔴 [WS] Gagal melakukan upgrade HTTP ke WebSocket: %v", err)
		return
	}
	defer clientConn.Close()

	// Initialize CookieJar
	jar, _ := cookiejar.New(nil)
	u, _ := url.Parse("https://trade.ajaib.co.id")
	uHT, _ := url.Parse("https://ht2.ajaib.co.id")

	// Parse initial cookies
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
			cookiesList = append(cookiesList, &http.Cookie{
				Name:  name,
				Value: val,
			})
		}
	}
	jar.SetCookies(u, cookiesList)
	jar.SetCookies(uHT, cookiesList)

	// Ekstrak data dari Cookies secara otomatis untuk priming GET request
	accessToken := getCookieValue(cfg.Cookies, "trade_access_token")
	hashedEmail := getCookieValue(cfg.Cookies, "trade_hashed_email")

	if accessToken == "" {
		log.Println("🔴 [UPSTREAM] trade_access_token tidak ditemukan di Cookies!")
		clientConn.WriteMessage(websocket.CloseMessage, websocket.FormatCloseMessage(websocket.CloseInternalServerErr, "Missing access token"))
		return
	}

	jwtData := decodeJWT(accessToken)
	if jwtData == nil {
		log.Println("🔴 [UPSTREAM] Gagal mendekode trade_access_token JWT!")
		clientConn.WriteMessage(websocket.CloseMessage, websocket.FormatCloseMessage(websocket.CloseInternalServerErr, "Invalid access token"))
		return
	}

	// Cek apakah token sudah expired
	_, timeLeft, isExpired := getTokenExpiry()
	if isExpired {
		log.Println("🔴 [UPSTREAM] Token sudah expired! Menunggu push token baru dari browser...")
		clientConn.WriteMessage(websocket.CloseMessage, websocket.FormatCloseMessage(websocket.CloseInternalServerErr, "Token expired - push new token"))
		return
	}
	log.Printf("🔑 [UPSTREAM] Token valid - expires in %.1f min", timeLeft.Minutes())

	// GET ke https://ht2.ajaib.co.id/api/v1/stock-regular/account menggunakan curl untuk melewati proteksi Cloudflare WAF
	log.Println("🌐 [UPSTREAM] Langkah 1: GET ke https://ht2.ajaib.co.id/api/v1/stock-regular/account menggunakan curl...")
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
		log.Printf("🔴 [UPSTREAM] Eksekusi curl gagal: %v", err)
		clientConn.WriteMessage(websocket.CloseMessage, websocket.FormatCloseMessage(websocket.CloseInternalServerErr, "Curl priming failed"))
		return
	}

	// Pisahkan header dan body
	partsOut := strings.Split(string(curlOut), "\r\n\r\n")
	if len(partsOut) < 2 {
		partsOut = strings.Split(string(curlOut), "\n\n")
	}
	if len(partsOut) < 2 {
		log.Println("🔴 [UPSTREAM] Response dari curl tidak valid")
		clientConn.WriteMessage(websocket.CloseMessage, websocket.FormatCloseMessage(websocket.CloseInternalServerErr, "Invalid priming response"))
		return
	}

	headerPart := partsOut[0]
	bodyPart := strings.Join(partsOut[1:], "\n\n")

	// Ambil status code dari header
	statusCode := 0
	lines := strings.Split(headerPart, "\n")
	if len(lines) > 0 {
		statusLine := strings.TrimSpace(lines[0])
		partsStatus := strings.Split(statusLine, " ")
		if len(partsStatus) >= 2 {
			fmt.Sscanf(partsStatus[1], "%d", &statusCode)
		}
	}
	log.Printf("🌐 [UPSTREAM] API Status (via Curl): %d", statusCode)
	log.Printf("🌐 [UPSTREAM] API Response: %s", bodyPart)

	if statusCode != 200 {
		log.Printf("🔴 [UPSTREAM] Gagal mengautentikasi sesi di API ht2.ajaib.co.id! Status: %d", statusCode)
		clientConn.WriteMessage(websocket.CloseMessage, websocket.FormatCloseMessage(websocket.CloseInternalServerErr, "Priming unauthorized"))
		return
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

	// Setup header untuk upstream WebSocket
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

	log.Printf("🔌 [UPSTREAM] Menghubungkan ke Ajaib: %s", cfg.UpstreamURL)

	dialer := websocket.Dialer{
		HandshakeTimeout:  10 * time.Second,
		EnableCompression: true,
		Jar:               jar,
	}

	upstreamConn, resp, err := dialer.Dial(cfg.UpstreamURL, headers)
	if err != nil {
		log.Printf("🔴 [UPSTREAM] Dial gagal: %v", err)
		if resp != nil {
			log.Printf("🔴 [UPSTREAM] Response Status Code: %d", resp.StatusCode)
			body, _ := io.ReadAll(resp.Body)
			log.Printf("🔴 [UPSTREAM] Response Body: %s", string(body))
		}
		// Kirim close frame ke client
		clientConn.WriteMessage(websocket.CloseMessage, websocket.FormatCloseMessage(websocket.CloseInternalServerErr, "Gagal koneksi ke upstream"))
		return
	}
	defer upstreamConn.Close()

	// Track active upstream connection
	upstreamMutex.Lock()
	activeUpstream = upstreamConn
	upstreamMutex.Unlock()

	log.Println("🟢 [PROXY] Terhubung ke Ajaib. Memulai relai pesan...")

	errChan := make(chan error, 2)

	// Client -> Upstream (Upload)
	go func() {
		for {
			msgType, payload, err := clientConn.ReadMessage()
			if err != nil {
				errChan <- fmt.Errorf("membaca dari client gagal: %w", err)
				return
			}

			// Tampilkan preview data yang dikirim client
			log.Printf("➡️ [CLIENT -> UPSTREAM] Type: %d, Size: %d bytes, Preview: %.100s", msgType, len(payload), string(payload))

			err = upstreamConn.WriteMessage(msgType, payload)
			if err != nil {
				errChan <- fmt.Errorf("menulis ke upstream gagal: %w", err)
				return
			}
		}
	}()

	// Upstream -> Client (Download)
	go func() {
		for {
			msgType, payload, err := upstreamConn.ReadMessage()
			if err != nil {
				errChan <- fmt.Errorf("membaca dari upstream gagal: %w", err)
				return
			}

			// Tampilkan preview data orderbook dari Ajaib
			log.Printf("⬅️ [UPSTREAM -> CLIENT] Type: %d, Size: %d bytes, Preview: %.150s", msgType, len(payload), string(payload))

			err = clientConn.WriteMessage(msgType, payload)
			if err != nil {
				errChan <- fmt.Errorf("menulis ke client gagal: %w", err)
				return
			}
		}
	}()

	// Tunggu sampai salah satu sisi error/closed
	err = <-errChan
	log.Printf("🔌 [PROXY] Koneksi ditutup: %v", err)

	// Clear active upstream
	upstreamMutex.Lock()
	activeUpstream = nil
	upstreamMutex.Unlock()
}

// ==================== HTTP ENDPOINTS ====================

func handleStatus(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	cfg := getCachedConfig()

	status := map[string]interface{}{
		"status":    "online",
		"engine":    "golang-proxy",
		"has_token": cfg != nil && cfg.Cookies != "",
	}

	json.NewEncoder(w).Encode(status)
}

func handleHealth(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Access-Control-Allow-Origin", "*")

	cfg := getCachedConfig()

	health := map[string]interface{}{
		"status":  "online",
		"engine":  "golang-proxy-v2",
		"version": "2.0.0",
	}

	if cfg != nil && cfg.Cookies != "" {
		accessToken := getCookieValue(cfg.Cookies, "trade_access_token")
		refreshToken := getCookieValue(cfg.Cookies, "trade_refresh_token")

		health["has_access_token"] = accessToken != ""
		health["has_refresh_token"] = refreshToken != ""

		if accessToken != "" {
			jwt := decodeJWT(accessToken)
			if jwt != nil {
				expiresAt := time.Unix(jwt.Exp, 0)
				timeLeft := time.Until(expiresAt)

				health["token_expires_at"] = expiresAt.Format(time.RFC3339)
				health["token_expires_in_seconds"] = int(timeLeft.Seconds())
				health["token_expires_in_human"] = fmt.Sprintf("%.1f minutes", timeLeft.Minutes())
				health["token_is_expired"] = timeLeft <= 0
				health["device_signature"] = jwt.DeviceSignature

				if timeLeft <= 0 {
					health["token_status"] = "EXPIRED"
				} else if timeLeft <= 5*time.Minute {
					health["token_status"] = "WARNING"
				} else {
					health["token_status"] = "HEALTHY"
				}
			}
		}

		if !lastTokenUpdate.IsZero() {
			health["last_token_push"] = lastTokenUpdate.Format(time.RFC3339)
			health["last_token_push_ago"] = fmt.Sprintf("%.1f minutes", time.Since(lastTokenUpdate).Minutes())
		}
	} else {
		health["token_status"] = "NO_TOKEN"
		health["has_access_token"] = false
		health["has_refresh_token"] = false
	}

	// Telegram configured?
	if cfg != nil {
		health["telegram_configured"] = cfg.TelegramBot != "" && cfg.TelegramChat != ""
	}

	json.NewEncoder(w).Encode(health)
}

func handleUpdateConfig(w http.ResponseWriter, r *http.Request) {
	// CORS headers untuk Tampermonkey
	w.Header().Set("Access-Control-Allow-Origin", "*")
	w.Header().Set("Access-Control-Allow-Methods", "POST, OPTIONS")
	w.Header().Set("Access-Control-Allow-Headers", "Content-Type")

	if r.Method == http.MethodOptions {
		w.WriteHeader(http.StatusOK)
		return
	}

	if r.Method != http.MethodPost {
		http.Error(w, "Method Not Allowed", http.StatusMethodNotAllowed)
		return
	}

	body, err := io.ReadAll(r.Body)
	if err != nil {
		http.Error(w, "Bad Request", http.StatusBadRequest)
		return
	}
	defer r.Body.Close()

	var newConfig Config
	if err := json.Unmarshal(body, &newConfig); err != nil {
		http.Error(w, "Invalid JSON", http.StatusBadRequest)
		return
	}

	// Ambil config saat ini untuk mempertahankan field yang tidak diupdate
	current, _ := loadConfig()
	if current == nil {
		current = &Config{}
	}

	oldAccessToken := getCookieValue(current.Cookies, "trade_access_token")

	if newConfig.UpstreamURL != "" {
		current.UpstreamURL = newConfig.UpstreamURL
	}
	if newConfig.Origin != "" {
		current.Origin = newConfig.Origin
	}
	if newConfig.UserAgent != "" {
		current.UserAgent = newConfig.UserAgent
	}
	if newConfig.Cookies != "" {
		current.Cookies = newConfig.Cookies
	}
	if newConfig.TelegramBot != "" {
		current.TelegramBot = newConfig.TelegramBot
	}
	if newConfig.TelegramChat != "" {
		current.TelegramChat = newConfig.TelegramChat
	}

	if err := saveConfig(current); err != nil {
		log.Printf("🔴 [CONFIG] Gagal menyimpan update config: %v", err)
		http.Error(w, "Failed to save config", http.StatusInternalServerError)
		return
	}

	// Check if token actually changed
	newAccessToken := getCookieValue(current.Cookies, "trade_access_token")
	if newAccessToken != oldAccessToken && newAccessToken != "" {
		lastTokenUpdate = time.Now()
		tokenAlertSent = false // Reset alert flag
		log.Printf("🔄 [CONFIG] Token baru diterima! (push dari %s)", r.RemoteAddr)

		// Decode dan log info token baru
		jwt := decodeJWT(newAccessToken)
		if jwt != nil {
			expiresAt := time.Unix(jwt.Exp, 0)
			timeLeft := time.Until(expiresAt)
			log.Printf("🔑 [CONFIG] Token baru expires at: %s (dalam %.1f menit)", expiresAt.Format("15:04:05"), timeLeft.Minutes())
		}
	}

	log.Println("🚀 [CONFIG] Config berhasil diupdate via HTTP Endpoint!")
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusOK)

	response := map[string]interface{}{
		"status":  "success",
		"message": "Config updated",
		"token_changed": newAccessToken != oldAccessToken,
	}
	json.NewEncoder(w).Encode(response)
}

func handleForceRefresh(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Access-Control-Allow-Origin", "*")

	if r.Method == http.MethodOptions {
		w.WriteHeader(http.StatusOK)
		return
	}

	log.Println("🔄 [FORCE-REFRESH] Menerima request force refresh config...")

	cfg, err := loadConfig()
	if err != nil {
		log.Printf("🔴 [FORCE-REFRESH] Gagal reload config: %v", err)
		http.Error(w, "Failed to reload config", http.StatusInternalServerError)
		return
	}

	accessToken := getCookieValue(cfg.Cookies, "trade_access_token")
	response := map[string]interface{}{
		"status":    "success",
		"message":   "Config reloaded from disk",
		"has_token": accessToken != "",
	}

	if accessToken != "" {
		jwt := decodeJWT(accessToken)
		if jwt != nil {
			expiresAt := time.Unix(jwt.Exp, 0)
			timeLeft := time.Until(expiresAt)
			response["token_expires_in"] = fmt.Sprintf("%.1f minutes", timeLeft.Minutes())
			response["token_is_expired"] = timeLeft <= 0
		}
	}

	json.NewEncoder(w).Encode(response)
}

// ==================== MAIN ====================

func main() {
	// Load config di awal start
	if _, err := loadConfig(); err != nil {
		log.Printf("⚠️ [CONFIG] Peringatan: config.json tidak ditemukan atau korup, menggunakan default kosong. (%v)", err)
		// Setup default kosong
		saveConfig(&Config{
			UpstreamURL: "wss://trade.ajaib.co.id/ws/stock/order-book-custom",
			Origin:      "https://trade.ajaib.co.id",
			UserAgent:   "Mozilla/5.0 (Linux; Android 6.0; Nexus 5 Build/MRA58N) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/148.0.0.0 Mobile Safari/537.36",
		})
	}

	// Inisialisasi lastTokenUpdate dari config yang ada
	cfg := getCachedConfig()
	if cfg != nil {
		accessToken := getCookieValue(cfg.Cookies, "trade_access_token")
		if accessToken != "" {
			lastTokenUpdate = time.Now()
			jwt := decodeJWT(accessToken)
			if jwt != nil {
				expiresAt := time.Unix(jwt.Exp, 0)
				timeLeft := time.Until(expiresAt)
				log.Printf("🔑 [STARTUP] Token ditemukan - expires in: %.1f min", timeLeft.Minutes())
			}
		}
	}

	http.HandleFunc("/ws", handleWebSocketProxy)
	http.HandleFunc("/status", handleStatus)
	http.HandleFunc("/v1/health", handleHealth)
	http.HandleFunc("/v1/update-config", handleUpdateConfig)
	http.HandleFunc("/v1/force-refresh", handleForceRefresh)

	port := "18766"
	if p := os.Getenv("PORT"); p != "" {
		port = p
	}

	log.Printf("🚀 Ajaib Go Proxy v2.0 berjalan di http://0.0.0.0:%s", port)
	log.Printf("🔗 Endpoint WebSocket:      ws://localhost:%s/ws", port)
	log.Printf("🔗 Endpoint Config Update:   http://localhost:%s/v1/update-config", port)
	log.Printf("🔗 Endpoint Health Check:    http://localhost:%s/v1/health", port)
	log.Printf("🔗 Endpoint Force Refresh:   http://localhost:%s/v1/force-refresh", port)
	log.Println("")
	log.Println("📋 Cara penggunaan:")
	log.Println("   1. Login ke https://trade.ajaib.co.id di browser")
	log.Println("   2. Aktifkan Tampermonkey script untuk push token otomatis")
	log.Println("   3. Atau POST token manual ke /v1/update-config")
	log.Println("   4. Cek status token di /v1/health")

	// Mulai monitoring token
	startTokenMonitor()

	if err := http.ListenAndServe("0.0.0.0:"+port, nil); err != nil {
		log.Fatalf("🔴 Server gagal berjalan: %v", err)
	}
}
