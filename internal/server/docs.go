package server

import (
	_ "embed"
	"net/http"
	"regexp"
	"sort"
	"strings"
)

// The public API, described once here and served as OpenAPI 3.1 at
// /api/openapi.json; the web app renders it at /docs.

type apiDoc struct {
	Method, Path, Tag, Summary string
	Auth                       string // "" (signed in / API token), public, admin, agent
	Query                      []string
	Body                       string // JSON example
	Resp                       string // JSON example
}

var apiDocs = []apiDoc{
	// accounts
	{"POST", "/api/oauth/token", "Ứng dụng", "Đổi client_id + client_secret của ứng dụng (Quản trị → Ứng dụng API) lấy access token 1 giờ (OAuth 2 client_credentials; form, JSON hoặc HTTP Basic). scope (cách nhau bằng dấu cách) thu hẹp quyền", "public", nil, `{"grant_type":"client_credentials","client_id":"riic_…","client_secret":"riics_…","scope":"library:read download"}`, `{"access_token":"riiat_…","token_type":"Bearer","expires_in":3600,"scope":"download library:read"}`},
	{"POST", "/api/auth/login", "Tài khoản", "Đăng nhập bằng email + mật khẩu (đặt cookie phiên)", "public", nil, `{"email":"ban@example.com","password":"••••••••"}`, `{"user":{"id":"…","email":"ban@example.com","role":"listener"},"usedBytes":0,"limitBytes":2147483648}`},
	{"POST", "/api/auth/otp", "Tài khoản", "Gửi mã 6 số qua email (purpose: login | reset)", "public", nil, `{"email":"ban@example.com","purpose":"login"}`, `{"ok":true,"ttlSec":600}`},
	{"POST", "/api/auth/otp/verify", "Tài khoản", "Đăng nhập bằng mã", "public", nil, `{"email":"ban@example.com","code":"123456"}`, ``},
	{"POST", "/api/auth/reset", "Tài khoản", "Đặt lại mật khẩu bằng mã", "public", nil, `{"email":"ban@example.com","code":"123456","password":"mới…","confirm":"mới…"}`, ``},
	{"POST", "/api/auth/logout", "Tài khoản", "Đăng xuất", "public", nil, ``, `{"ok":true}`},
	{"GET", "/api/me", "Tài khoản", "Tài khoản đang dùng, dung lượng đã dùng", "", nil, ``, `{"user":{"id":"…","email":"…","name":"…","role":"listener","storageLimitMb":2048},"usedBytes":123456,"tracks":12}`},
	{"PATCH", "/api/me", "Tài khoản", "Đổi tên hiển thị", "", nil, `{"name":"Tên mới"}`, ``},
	{"POST", "/api/me/password", "Tài khoản", "Đổi mật khẩu (mật khẩu cũ + mới hai lần)", "", nil, `{"current":"…","password":"…","confirm":"…"}`, ``},
	{"GET", "/api/tokens", "Tài khoản", "Danh sách token cá nhân", "", nil, ``, `[{"id":"…","kind":"api","name":"script","prefix":"rii_1a2b3c","createdAt":0,"lastUsedAt":0}]`},
	{"POST", "/api/tokens", "Tài khoản", "Tạo token agent Discord (kind: agent). Token API cá nhân không còn tạo mới: dùng ứng dụng API", "", nil, `{"kind":"agent"}`, `{"token":"rii_…","info":{"id":"…"}}`},
	{"DELETE", "/api/tokens/{id}", "Tài khoản", "Thu hồi token", "", nil, ``, ``},
	{"GET", "/api/settings", "Tài khoản", "Cài đặt cá nhân", "", nil, ``, `{"crossfadeSec":4,"normalize":true,"autoplayMode":"free","language":"vi"}`},
	{"PUT", "/api/settings", "Tài khoản", "Lưu cài đặt cá nhân (gửi một phần cũng được)", "", nil, `{"crossfadeSec":6}`, ``},
	{"GET", "/api/app/downloads", "Tài khoản", "Link tải ứng dụng máy tính mới nhất theo hệ máy (windows | macArm | macIntel | linux). Chỉ có những file bản đó có; files rỗng khi chưa lấy được", "", nil, ``, `{"version":"1.0.42","files":{"windows":"https://github.com/…/RiiMusic_1.0.42_x64-setup.exe"}}`},
	{"GET", "/api/support", "Tài khoản", "Góp ý về ứng dụng có bật không, đã đến lúc hỏi chưa (due), link ủng hộ", "", nil, ``, `{"feedback":true,"due":false,"donateUrl":"https://ko-fi.com/…"}`},
	{"POST", "/api/support/feedback", "Tài khoản", "Gửi góp ý về ứng dụng tới webhook của máy chủ. Cần rating (1–5) hoặc message; kind: bug | idea | other", "", nil, `{"rating":5,"kind":"idea","message":"…","contact":""}`, `{"ok":true}`},
	{"POST", "/api/support/snooze", "Tài khoản", "Nhắc góp ý lại sau 14 ngày; forever: không hỏi nữa", "", nil, `{"forever":false}`, `{"ok":true}`},
	{"PUT", "/api/settings/translate-key", "Tài khoản", "Lưu khoá API của dịch vụ dịch lời (service: ai | libre); key rỗng = xoá. Khoá được mã hoá và không bao giờ trả về", "", nil, `{"service":"ai","key":"sk-…"}`, ``},

	// library
	{"GET", "/api/tracks", "Thư viện", "Mọi bài trong thư viện của bạn", "", []string{"sort: added | title | artist | plays"}, ``, `[{"id":"…","title":"…","artist":"…","album":"…","durationMs":215000,"playCount":3,"liked":false,"lang":"vi"}]`},
	{"GET", "/api/tracks/{id}", "Thư viện", "Một bài", "", nil, ``, ``},
	{"PATCH", "/api/tracks/{id}", "Thư viện", "Sửa tên bài / nghệ sĩ / album", "", nil, `{"title":"…","artist":"…"}`, ``},
	{"DELETE", "/api/tracks/{id}", "Thư viện", "Bỏ bài khỏi thư viện của bạn", "", nil, ``, ``},
	{"GET", "/api/tracks/{id}/stream", "Thư viện", "File nhạc (hỗ trợ Range); download=1 để tải về với tên “Nghệ sĩ - Tên bài”", "", nil, ``, ``},
	{"GET", "/api/tracks/{id}/video", "Thư viện", "MV của bài (BETA) và chỗ khớp với file nhạc: từ mốc at (ms của bài) trở đi, video ở giây của bài + offset. Lần đầu mất vài giây; 404 no_video khi không có", "", nil, ``, `{"videoId":"…","title":"…","sync":[{"at":0,"offset":12340}]}`},
	{"GET", "/api/tracks/{id}/video/stream", "Thư viện", "Hình của MV, không có tiếng, phát thẳng từ YouTube qua máy chủ, không lưu lại (hỗ trợ Range); h = 360, 480, 720 (mặc định) hoặc 1080, là độ cao tối đa", "", []string{"h"}, ``, ``},
	{"GET", "/api/tracks/{id}/cover", "Thư viện", "Ảnh bìa 720×720 JPEG", "", nil, ``, ``},
	{"GET", "/api/tracks/{id}/lyrics", "Lời bài hát", "Lời của bạn (của bạn chọn → cộng đồng chọn → tự động)", "", nil, ``, `{"plain":"…","synced":"[00:12.30] …","source":"lrclib","offsetMs":0,"choice":"auto"}`},
	{"GET", "/api/tracks/{id}/similar", "Thư viện", "Bài nghe giống (đặc trưng âm thanh, phong cách)", "", nil, ``, ``},
	{"GET", "/api/tracks/{id}/lyrics/candidates", "Lời bài hát", "Tìm lời trên LRCLIB bằng từ khoá của bạn", "", []string{"title", "artist", "q: tìm tự do"}, ``, `{"results":[{"id":123,"title":"…","artist":"…","synced":true,"picks":2,"durationOk":true}]}`},
	{"GET", "/api/tracks/{id}/lyrics/words", "Lời bài hát", "Mốc thời gian (ms) từng chữ, đo từ giọng hát trong bài (method: voice) hoặc có sẵn trong LRC (lrc). Lần đầu mất vài giây, sau đó lấy từ bộ nhớ đệm", "", nil, ``, `{"method":"voice","offsetMs":0,"lines":[{"t":12300,"text":"Em ơi","words":[{"w":"Em ","s":12310,"e":12690},{"w":"ơi","s":12690,"e":13500}]}]}`},
	{"GET", "/api/tracks/{id}/lyrics/romaji", "Lời bài hát", "Phiên âm La-tinh của lời tiếng Nhật, mỗi dòng lời một dòng (rỗng nếu dòng không có chữ Nhật)", "", nil, ``, `{"lines":["yoru ni kakeru",""]}`},
	{"POST", "/api/tracks/{id}/lyrics/translate", "Lời bài hát", "Dịch lời bằng dịch vụ chọn trong cài đặt (player.translateVia), mỗi dòng lời một dòng. Kết quả được lưu lại", "", nil, `{"to":"vi"}`, `{"to":"vi","lines":["Chạy vào màn đêm",""]}`},
	{"PUT", "/api/tracks/{id}/lyrics", "Lời bài hát", "Chọn lời (lrclibId), dán lời (text), chỉnh lệch (offsetMs) hoặc reset", "", nil, `{"lrclibId":123}`, ``},
	{"GET", "/api/artists", "Thư viện", "Nghệ sĩ trong thư viện", "", nil, ``, ``},
	{"GET", "/api/artist", "Thư viện", "Một nghệ sĩ: bài (kể cả góp giọng), album", "", []string{"name"}, ``, ``},
	{"GET", "/api/artist/similar", "Thư viện", "Nghệ sĩ tương tự (từ Deezer / Last.fm và thư viện)", "", []string{"name"}, ``, ``},
	{"GET", "/api/genres", "Thư viện", "Thể loại / tag trong thư viện và số bài mỗi loại (tự gắn ngầm từ Deezer, Last.fm)", "", nil, ``, `[{"name":"pop","count":12}]`},
	{"GET", "/api/artist/web", "Tìm kiếm", "Bài hát và album của nghệ sĩ trên YouTube Music", "", []string{"name"}, ``, `{"songs":[],"albums":[]}`},
	{"GET", "/api/albums", "Thư viện", "Album trong thư viện", "", nil, ``, ``},
	{"GET", "/api/album", "Thư viện", "Một album", "", []string{"name", "artist"}, ``, ``},
	{"GET", "/api/web/list", "Tìm kiếm", "Các bài của một album / playlist YouTube Music", "", []string{"id: playlist id (OLAK5uy_… / PL…)"}, ``, `{"id":"…","title":"…","tracks":[]}`},
	{"POST", "/api/web/list/save", "Tìm kiếm", "Lưu album / playlist thành playlist RiiMusic (tải các bài vào đó)", "", nil, `{"id":"OLAK5uy_…"}`, `{"playlist":{},"queued":8,"added":2}`},
	{"GET", "/api/album/full", "Thư viện", "Đủ bài của album (từ YouTube Music), đánh dấu bài đã có", "", []string{"name", "artist"}, ``, ``},
	{"PUT", "/api/likes/{id}", "Thư viện", "Thích bài", "", nil, ``, `{"liked":true}`},
	{"DELETE", "/api/likes/{id}", "Thư viện", "Bỏ thích", "", nil, ``, `{"liked":false}`},
	{"GET", "/api/follows", "Thư viện", "Nghệ sĩ đang theo dõi (kèm số bài trong thư viện)", "", nil, ``, `[{"name":"Đen","trackCount":12,"followedAt":0}]`},
	{"PUT", "/api/follows", "Thư viện", "Theo dõi nghệ sĩ (image: ảnh https, tuỳ chọn)", "", nil, `{"name":"Đen"}`, `{"following":true}`},
	{"DELETE", "/api/follows", "Thư viện", "Bỏ theo dõi nghệ sĩ", "", []string{"name"}, ``, `{"following":false}`},
	{"GET", "/api/search", "Tìm kiếm", "Tìm trên YouTube Music (scope=web) hoặc trong thư viện", "", []string{"q", "scope: web | library", "kind: songs | albums | playlists | videos"}, ``, `{"results":[{"id":"videoId","title":"…","artist":"…","inLibrary":"","onServer":true}]}`},

	// playlists
	{"GET", "/api/playlists", "Playlist", "Playlist của bạn (kể cả Yêu thích)", "", nil, ``, ``},
	{"POST", "/api/playlists", "Playlist", "Tạo playlist (thường hoặc thông minh với rule)", "", nil, `{"name":"Đi làm","trackIds":["…"]}`, ``},
	{"GET", "/api/playlists/{id}", "Playlist", "Playlist và các bài", "", nil, ``, ``},
	{"PATCH", "/api/playlists/{id}", "Playlist", "Đổi tên / luật", "", nil, `{"name":"…"}`, ``},
	{"DELETE", "/api/playlists/{id}", "Playlist", "Xoá playlist", "", nil, ``, ``},
	{"POST", "/api/playlists/{id}/items", "Playlist", "Thêm bài", "", nil, `{"trackIds":["…"]}`, ``},
	{"PUT", "/api/playlists/{id}/items", "Playlist", "Sắp xếp lại (đủ mọi bài, theo thứ tự mới)", "", nil, `{"trackIds":["…"]}`, ``},
	{"DELETE", "/api/playlists/{id}/items/{trackId}", "Playlist", "Bỏ một bài", "", nil, ``, ``},
	{"GET", "/api/playlists/{id}/export", "Playlist", "Xuất M3U (hoặc JSON với format=json)", "", []string{"format: m3u | json"}, ``, ``},

	// downloads
	{"GET", "/api/downloads", "Tải về", "Danh sách tải của bạn", "", nil, ``, `{"jobs":[{"id":"…","status":"downloading","progress":0.4,"stage":"Đang tải"}]}`},
	{"POST", "/api/downloads", "Tải về", "Tải link YouTube / YouTube Music / playlist, link Spotify (bài, album, playlist, nghệ sĩ) hoặc từ khoá (mỗi dòng một mục)", "", nil, `{"input":"https://music.youtube.com/watch?v=…"}`, `{"jobs":[{"id":"…","status":"queued"}],"errors":[]}`},
	{"DELETE", "/api/downloads", "Tải về", "Xoá các mục đã xong khỏi danh sách tải (?errors=1: chỉ các mục lỗi)", "", nil, ``, ``},
	{"POST", "/api/downloads/{id}/retry", "Tải về", "Thử lại job lỗi", "", nil, ``, ``},
	{"DELETE", "/api/downloads/{id}", "Tải về", "Huỷ / xoá job", "", nil, ``, ``},
	{"GET", "/api/events", "Tải về", "Server-sent events: job, library, playlists, settings, trackGain…", "", nil, ``, ``},

	// listening & recommendations
	{"POST", "/api/events/listen", "Nghe & gợi ý", "Ghi một lượt nghe", "", nil, `{"trackId":"…","playedMs":180000,"action":"finish"}`, ``},
	{"POST", "/api/events/progress", "Nghe & gợi ý", "Số mili giây đã nghe của bài đang phát (gửi lại nhiều lần; startedAt giữ nguyên và dùng lại khi ghi lượt nghe)", "", nil, `{"trackId":"…","playedMs":45000,"startedAt":1767150000000}`, ``},
	{"GET", "/api/history", "Nghe & gợi ý", "Nghe gần đây", "", []string{"limit"}, ``, ``},
	{"GET", "/api/stats", "Nghe & gợi ý", "Thống kê nghe", "", []string{"days", "tz: phút lệch UTC (getTimezoneOffset)"}, ``, ``},
	{"GET", "/api/home", "Nghe & gợi ý", "Trang chủ: tiếp tục nghe, mix, gợi ý", "", nil, ``, ``},
	{"GET", "/api/radio", "Nghe & gợi ý", "Radio quanh một bài (cùng ngôn ngữ)", "", []string{"seed: track id"}, ``, `{"name":"Radio: …","tracks":[]}`},
	{"GET", "/api/recs/foryou", "Nghe & gợi ý", "Gợi ý trong thư viện", "", nil, ``, ``},
	{"GET", "/api/recs/discover", "Nghe & gợi ý", "Nghệ sĩ và bài mới ngoài thư viện", "", nil, ``, ``},
	{"GET", "/api/recs/autoplay", "Nghe & gợi ý", "Bài mới để tự phát sau một bài", "", []string{"seed", "ext: số bài (0–4)"}, ``, ``},
	{"POST", "/api/recs/mood", "Nghe & gợi ý", "Playlist theo tâm trạng (happy | sad | chill | energetic | focus)", "", nil, `{"mood":"chill"}`, `{"name":"Thư giãn","tracks":[]}`},
	{"POST", "/api/feedback", "Nghe & gợi ý", "“Không thích” nghệ sĩ / bài (value -1), bỏ (0)", "", nil, `{"kind":"artist","key":"Tên nghệ sĩ","value":-1}`, ``},
	{"GET", "/api/feedback", "Nghe & gợi ý", "Nghệ sĩ và bài bạn đã đánh dấu không thích", "", nil, ``, `[{"kind":"artist","key":"Tên nghệ sĩ","name":"Tên nghệ sĩ","at":0}]`},

	// share
	{"GET", "/api/tracks/{id}/share", "Chia sẻ", "Tạo link chia sẻ", "", nil, ``, `{"url":"https://…/s/…"}`},
	{"GET", "/api/share/{tok}", "Chia sẻ", "Thông tin bài được chia sẻ (access: preview | add | full)", "public", nil, ``, ``},
	{"GET", "/api/share/{tok}/preview", "Chia sẻ", "Đoạn nghe thử 30 giây", "public", nil, ``, ``},
	{"POST", "/api/share/{tok}/add", "Chia sẻ", "Thêm bài được chia sẻ vào thư viện", "", nil, ``, ``},

	// discord
	{"POST", "/api/nowplaying", "Discord", "Báo bài đang phát (khi bật Trạng thái Discord)", "", nil, `{"trackId":"…","positionMs":42000,"playing":true}`, ``},
	{"POST", "/api/playback", "Phát nhạc", "Báo trạng thái phát của thiết bị này (đồng bộ giữa thiết bị, Discord)", "", nil, `{"deviceId":"…","deviceName":"Chrome · Windows","trackId":"…","positionMs":42000,"playing":true,"upcoming":["…"]}`, ``},
	{"GET", "/api/playback", "Phát nhạc", "Phiên phát gần nhất (thiết bị, bài, vị trí, hàng chờ) để tiếp tục ở đây", "", nil, ``, `{"session":{},"tracks":[]}`},
	{"GET", "/api/stream/{videoId}", "Stream", "Âm thanh của video YouTube, phát thẳng qua máy chủ không cần tải vào thư viện (hỗ trợ Range; bài đã có trong thư viện thì lấy từ đĩa). Dành cho bot, ví dụ Discord", "", nil, ``, ``},
	{"GET", "/api/stream/{videoId}/info", "Stream", "Tên bài, nghệ sĩ, thời lượng, định dạng và link stream của video YouTube", "", nil, ``, `{"videoId":"…","title":"…","artist":"…","durationMs":215000,"mime":"audio/webm","streamUrl":"/api/stream/…"}`},
	{"GET", "/api/local", "Ứng dụng máy tính", "Chế độ chạy, thư mục nhạc, có mã hoá không, tiến độ chuyển thư mục", "", nil, ``, `{"mode":"local","musicDir":"C:\\Users\\…\\Music\\RiiMusic","encrypted":true}`},
	{"POST", "/api/local/music-dir", "Ứng dụng máy tính", "Chuyển nhạc sang thư mục khác (chế độ Local)", "", nil, `{"path":"D:\\Music\\RiiMusic"}`, ``},
	{"GET", "/api/admin/enrich", "Quản trị", "Tiến độ gắn thể loại / lời trong file, trạng thái giới hạn Last.fm và Deezer", "", nil, ``, `{"tracks":120,"genresDone":80,"genresTagged":64,"genresPending":40,"provider":"lastfm"}`},
	{"POST", "/api/admin/enrich/resync", "Quản trị", "Đồng bộ lại: gắn thể loại lại cho mọi bài (theo hàng chờ) và tính lại ngôn ngữ", "", nil, ``, ``},
	{"GET", "/api/streak", "Nghe & gợi ý", "Chuỗi ngày nghe (≥ 10 phút/ngày), kỷ lục, giai đoạn của Vani; tz = getTimezoneOffset()", "", []string{"tz"}, ``, `{"current":5,"best":9,"todayMinutes":12,"goalMinutes":10,"todayDone":true,"stage":2,"nextStageAt":14,"week":[0,15,20,11,30,12,12]}`},
	{"POST", "/api/devices", "Phát nhạc", "Thiết bị này đang mở app (mỗi 30 giây), để chọn làm nơi phát", "", nil, `{"deviceId":"…","deviceName":"Chrome · Windows"}`, ``},
	{"GET", "/api/devices", "Phát nhạc", "Các thiết bị đang mở app; thiết bị giữ phiên phát có active / playing", "", nil, ``, `[{"deviceId":"…","deviceName":"Chrome · Windows","active":true,"playing":true}]`},
	{"POST", "/api/rooms", "Nghe chung", "Tạo phòng (mã 6 ký tự) với hàng chờ của bạn; bạn là chủ phòng", "", nil, `{"queue":["…"],"index":0,"positionMs":0,"playing":true}`, `{"room":{"code":"K7M2QX"},"tracks":[]}`},
	{"GET", "/api/rooms/mine", "Nghe chung", "Phòng bạn đang ở (để vào lại sau khi tải lại trang)", "", nil, ``, `{"room":null}`},
	{"GET", "/api/rooms/{code}", "Nghe chung", "Phòng: thành viên, trạng thái phát, bài", "", nil, ``, ``},
	{"POST", "/api/rooms/{code}/join", "Nghe chung", "Vào phòng bằng mã (mỗi tài khoản một chỗ; vào lại giữ vai trò)", "", nil, ``, ``},
	{"POST", "/api/rooms/{code}/leave", "Nghe chung", "Rời phòng (chủ phòng rời thì phòng đóng)", "", nil, ``, ``},
	{"POST", "/api/rooms/{code}/heartbeat", "Nghe chung", "Vẫn đang nghe (mỗi 20 giây)", "", nil, ``, `{"rev":3}`},
	{"POST", "/api/rooms/{code}/state", "Nghe chung", "Chủ phòng / người điều hành đổi bài, vị trí, phát / dừng", "", nil, `{"queue":["…"],"index":0,"positionMs":30000,"playing":true}`, `{"rev":4}`},
	{"POST", "/api/rooms/{code}/role", "Nghe chung", "Chủ phòng đặt vai trò: controller (điều hành) hoặc listener (chỉ nghe)", "", nil, `{"userId":"…","role":"controller"}`, ``},
	{"DELETE", "/api/rooms/{code}", "Nghe chung", "Chủ phòng đóng phòng", "", nil, ``, ``},
	{"POST", "/api/playback/command", "Phát nhạc", "Điều khiển từ xa thiết bị đang phát: play, pause, toggle, next, prev, seek, volume, jump, remove, move, playNow, queue, shuffle, repeat", "", nil, `{"target":"<deviceId>","cmd":"seek","positionMs":60000}`, ``},
	{"GET", "/api/agent/nowplaying", "Discord", "Agent đọc bài đang phát (token loại agent)", "agent", nil, ``, `{"nowPlaying":{"title":"…"},"discordClientId":"…"}`},
	{"POST", "/api/spotify/import", "Tải về", "Tải bài / album / playlist / nghệ sĩ từ liên kết Spotify (khớp trên YouTube Music); save: album và playlist thành playlist", "", nil, `{"url":"https://open.spotify.com/playlist/…","save":true}`, `{"kind":"playlist","title":"…","queued":50,"added":0,"playlistId":"…"}`},
	{"GET", "/api/spotify/resolve", "Phát (bot)", "Bài của một liên kết Spotify kèm video YouTube khớp, không tải gì. Query: url (liên kết Spotify), limit (số bài khớp ngay, 1–100, mặc định 25), offset (lấy tiếp từ bài thứ mấy), prepare (chuẩn bị link phát cho mấy video đầu, 0–3, mặc định 1)", "", nil, ``, `{"kind":"playlist","title":"…","total":50,"offset":0,"songs":[{"spotifyId":"…","title":"…","artists":"…","durationMs":231589,"videoId":"…","streamUrl":"/api/stream/…","score":1}]}`},
	{"POST", "/api/stream/prepare", "Phát (bot)", "Chuẩn bị trước link phát của tối đa 10 video (hàng đợi): lần phát sau bắt đầu ngay", "", nil, `{"videoIds":["kJQP7kiw5Fk"]}`, `{"preparing":1}`},
	{"GET", "/api/stream/{videoId}/lyrics", "Phát (bot)", "Lời bài hát của một video (thư viện nếu có, không thì LRCLIB theo tên, ca sĩ, thời lượng)", "", nil, ``, `{"synced":"[00:12.00] …","plain":"…","title":"…","artist":"…","source":"lrclib"}`},
	{"GET", "/api/karaoke/model", "Karaoke", "Mô hình AI tách nhạc nền (ONNX, hỗ trợ Range); ?m=kara|kara2|hq3|spleeter-vocals|spleeter-accompaniment (mặc định hq3)", "", nil, ``, ``},

	// admin
	{"GET", "/api/admin/users", "Admin", "Mọi tài khoản", "admin", nil, ``, ``},
	{"GET", "/api/admin/apps", "Admin", "Ứng dụng API và các quyền (scope) có thể cấp", "admin", nil, ``, ``},
	{"POST", "/api/admin/apps", "Admin", "Tạo ứng dụng API (secret chỉ hiện một lần)", "admin", nil, `{"name":"Discord bot","scopes":["stream","search"],"userId":"…"}`, `{"app":{"id":"…","clientId":"riic_…"},"clientSecret":"riics_…"}`},
	{"PATCH", "/api/admin/apps/{id}", "Admin", "Sửa tên, quyền, tài khoản, tắt / bật ứng dụng", "admin", nil, `{"disabled":true}`, ``},
	{"POST", "/api/admin/apps/{id}/secret", "Admin", "Tạo secret mới (secret cũ và token của nó hết hiệu lực)", "admin", nil, ``, `{"clientSecret":"riics_…"}`},
	{"DELETE", "/api/admin/apps/{id}", "Admin", "Xoá ứng dụng API", "admin", nil, ``, ``},
	{"GET", "/api/admin/spotify", "Admin", "Nhật ký chuyển Spotify → YouTube (khớp / không khớp)", "admin", nil, ``, ``},
	{"DELETE", "/api/admin/spotify/{id}", "Admin", "Quên kết quả khớp của một bài Spotify (lần sau tìm lại)", "admin", nil, ``, ``},
	{"POST", "/api/admin/users", "Admin", "Tạo tài khoản", "admin", nil, `{"email":"…","role":"listener","storageLimitMb":2048,"sendInvite":true}`, ``},
	{"PATCH", "/api/admin/users/{id}", "Admin", "Sửa vai trò, email, giới hạn, khoá, mật khẩu", "admin", nil, `{"storageLimitMb":4096}`, ``},
	{"DELETE", "/api/admin/users/{id}", "Admin", "Xoá tài khoản", "admin", nil, ``, ``},
	{"GET", "/api/admin/users/{id}/stats", "Admin", "Thói quen nghe của một người", "admin", []string{"days"}, ``, ``},
	{"GET", "/api/admin/system", "Admin", "Trạng thái máy chủ", "admin", nil, ``, ``},
	{"PUT", "/api/admin/branding", "Admin", "Tên, mô tả trang", "admin", nil, `{"name":"Nhạc nhà mình","description":"…"}`, ``},
}

var pathParamRe = regexp.MustCompile(`\{([a-zA-Z]+)\}`)

func (s *Server) handleOpenAPI(w http.ResponseWriter, r *http.Request) {
	b := s.branding()
	paths := map[string]map[string]any{}
	tags := map[string]bool{}
	for _, d := range apiDocs {
		tags[d.Tag] = true
		op := map[string]any{"tags": []string{d.Tag}, "summary": d.Summary, "operationId": strings.ToLower(d.Method) + strings.NewReplacer("/api/", "_", "/", "_", "{", "", "}", "").Replace(d.Path)}
		params := []map[string]any{}
		for _, m := range pathParamRe.FindAllStringSubmatch(d.Path, -1) {
			params = append(params, map[string]any{"name": m[1], "in": "path", "required": true, "schema": map[string]string{"type": "string"}})
		}
		for _, q := range d.Query {
			name, desc, _ := strings.Cut(q, ":")
			params = append(params, map[string]any{"name": strings.TrimSpace(name), "in": "query", "description": strings.TrimSpace(desc), "schema": map[string]string{"type": "string"}})
		}
		if len(params) > 0 {
			op["parameters"] = params
		}
		if d.Body != "" {
			op["requestBody"] = map[string]any{"content": map[string]any{"application/json": map[string]any{"example": rawJSON(d.Body)}}}
		}
		resp := map[string]any{"description": "OK"}
		if d.Resp != "" {
			resp["content"] = map[string]any{"application/json": map[string]any{"example": rawJSON(d.Resp)}}
		}
		op["responses"] = map[string]any{"200": resp, "401": map[string]string{"description": "Chưa đăng nhập / sai token"}}
		switch d.Auth {
		case "public":
			op["security"] = []any{}
		case "agent":
			op["security"] = []map[string][]string{{"agentToken": {}}}
		case "admin":
			op["x-role"] = "admin"
		}
		if paths[d.Path] == nil {
			paths[d.Path] = map[string]any{}
		}
		paths[d.Path][strings.ToLower(d.Method)] = op
	}
	tagList := []map[string]string{}
	for t := range tags {
		tagList = append(tagList, map[string]string{"name": t})
	}
	sort.Slice(tagList, func(i, j int) bool { return docTagOrder(tagList[i]["name"]) < docTagOrder(tagList[j]["name"]) })
	writeJSON(w, http.StatusOK, map[string]any{
		"openapi": "3.1.0",
		"info": map[string]any{
			"title":       b.Name + " API",
			"version":     Version,
			"description": "API của máy chủ nhạc " + b.Name + ". Dịch vụ khác dùng một ứng dụng API do admin tạo (Quản trị → Ứng dụng API): đổi client_id + client_secret tại POST /api/oauth/token lấy access token 1 giờ rồi gửi `Authorization: Bearer riiat_…`. Token chỉ gọi được các API thuộc quyền (scope) của ứng dụng, trong thư viện của tài khoản ứng dụng đại diện. Lỗi trả về `{\"error\": \"…\", \"code\": \"…\"}` (code cho máy: invalid_token, missing_scope, not_found, rate_limited…).",
		},
		"servers":  []map[string]string{{"url": s.baseURL(r)}},
		"tags":     tagList,
		"paths":    paths,
		"security": []map[string][]string{{"bearer": {}}, {"cookie": {}}},
		"components": map[string]any{"securitySchemes": map[string]any{
			"bearer":     map[string]string{"type": "http", "scheme": "bearer", "description": "Access token của ứng dụng API (riiat_…, POST /api/oauth/token); token cá nhân cũ (rii_…) vẫn dùng được"},
			"agentToken": map[string]string{"type": "http", "scheme": "bearer", "description": "Token loại agent (Discord)"},
			"cookie":     map[string]string{"type": "apiKey", "in": "cookie", "name": sessionCookie},
		}},
	})
}

func docTagOrder(t string) int {
	for i, x := range []string{"Tài khoản", "Thư viện", "Tìm kiếm", "Lời bài hát", "Playlist", "Tải về", "Nghe & gợi ý", "Chia sẻ", "Discord", "Admin"} {
		if x == t {
			return i
		}
	}
	return 99
}

type rawJSON string

func (j rawJSON) MarshalJSON() ([]byte, error) { return []byte(j), nil }

//go:embed client.ts
var clientTS []byte

// handleClientLib serves the TypeScript client library.
func (s *Server) handleClientLib(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	w.Header().Set("Content-Disposition", `attachment; filename="riimusic-client.ts"`)
	w.Write(clientTS)
}
