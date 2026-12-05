<div align="center">

# Antigravity Chrome Extension & MCP Bridge

**Điều khiển trực tiếp trình duyệt Google Chrome cá nhân của bạn từ Antigravity — hỗ trợ Multi-Profile ID, Tab Group riêng, cây Accessibility CDP gọn nhẹ và lớp phủ Human Takeover Overlay.**

[English](./README.md) | **Tiếng Việt**

[![Chrome MV3](https://img.shields.io/badge/Chrome-Manifest%20V3-4285F4?logo=googlechrome&logoColor=white)](https://developer.chrome.com/docs/extensions/develop/migrate/what-is-mv3)
[![MCP](https://img.shields.io/badge/Protocol-MCP%20(stdio)-06b6d4)](https://modelcontextprotocol.io/)
[![Node.js](https://img.shields.io/badge/Node.js-20%2B-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![Release](https://img.shields.io/github/v/release/hoangnamtaichua-prog/antygravity-extension?color=6366f1)](https://github.com/hoangnamtaichua-prog/antygravity-extension/releases/latest)
[![License: PolyForm Noncommercial 1.0.0](https://img.shields.io/badge/License-PolyForm%20Noncommercial%201.0.0-orange.svg)](./LICENSE)

</div>

---

## Giới thiệu

Thay vì dùng trình duyệt ẩn danh/headless tách biệt buộc bạn phải đăng nhập lại từng trang web, **Antigravity Chrome Extension** kết nối trực tiếp Antigravity với các profile Google Chrome thật trên máy bạn thông qua cầu nối local (`127.0.0.1:41923`).

### Tính năng nổi bật

- **Chạy trực tiếp trên Chrome đã đăng nhập sẵn** — Tận dụng phiên đăng nhập, cookie và các tab bạn đang mở sẵn (Facebook, GitHub, YouTube Studio, công cụ nội bộ...).
- **Định danh Multi-Profile ID (`agp_xxxxxxxx`)** — Chạy nhiều profile Chrome song song trên cùng một máy mà không đá nhau. Copy mã `Profile ID` trên Side Panel dán vào Antigravity để chỉ định chính xác profile cần thao tác, tránh mở nhầm profile.
- **Lớp phủ Human Takeover Overlay** — Tab đang được AI điều khiển có viền phát sáng, thanh trạng thái trên đỉnh, con trỏ chuột ảo di chuyển mượt và lớp khiên bảo vệ. Click bất kỳ đâu (hoặc nhấn `Esc`) để tạm dừng AI và giành quyền điều khiển tay (đăng nhập, 2FA, CAPTCHA, thanh toán), xong chỉ cần bấm **Done** để trả quyền cho AI chạy tiếp.
- **Tách biệt bằng `Antigravity` Tab Group** — Mọi tab AI thao tác được gom vào nhóm tab màu xanh tên `Antigravity`. Kéo tab ra khỏi nhóm sẽ lập tức thu hồi quyền điều khiển.
- **Lõi CDP 1.3 tiết kiệm token** — Rút gọn `Accessibility.getFullAXTree` kèm tọa độ thành danh sách `[e1]..[eN]`, chụp ảnh màn hình trực tiếp và hỗ trợ đính kèm file thẳng vào `<input type="file">` (kể cả trong Shadow DOM và iframe cùng origin).
- **Chạy 100% Local & Bảo mật** — Không qua máy chủ trung gian. Bridge chỉ lắng nghe trên `127.0.0.1` với Bearer token riêng, kiểm tra `Origin`/header chống truy cập từ web lạ, chặn các scheme nội bộ (`chrome://`, `file://`, `javascript:`) và có danh sách chặn tên miền tùy chỉnh.

---

## Kiến trúc hoạt động

```mermaid
flowchart LR
  subgraph Chrome["Google Chrome (1 hoặc nhiều profile)"]
    P1["Profile A (agp_8a3f9c12)<br/>Side Panel + CDP 1.3 + Overlay"]
    P2["Profile B (agp_3b9e21c0)<br/>Side Panel + CDP 1.3 + Overlay"]
  end

  subgraph Local["Máy local (127.0.0.1:41923)"]
    HUB["Local HTTP / WebSocket Hub<br/>Bearer Auth + Kiểm tra Origin + Định tuyến Profile"]
    MCP["Antigravity MCP Server<br/>(stdio · 26 tool browser_*)"]
  end

  AGY["Antigravity Agent / IDE / App"]

  P1 <-->|"WebSocket + JSON"| HUB
  P2 <-->|"WebSocket + JSON"| HUB
  HUB <-->|"In-process hoặc WS multiplex"| MCP
  MCP <-->|"MCP stdio"| AGY
```

---

## Yêu cầu hệ thống

- **Node.js 20+** (kiểm tra bằng `node -v`)
- **Google Chrome 137+** (hỗ trợ Manifest V3, `sidePanel` và `popover="manual"`)
- **Antigravity** (App, IDE hoặc CLI)

---

## Hướng dẫn cài đặt từng bước

### Bước 1 — Clone mã nguồn, cài thư viện, build và chạy test

```bash
git clone https://github.com/hoangnamtaichua-prog/antygravity-extension.git
cd antygravity-extension
npm install
npm run build
npm test
```

> Lệnh trên sẽ biên dịch cả 3 workspace (`shared`, `mcp-bridge`, `chrome-extension`) ra thư mục `dist/`, tự động tạo bộ icon PNG và chạy toàn bộ bộ test tự động kiểm tra cầu nối & giao thức MCP.

### Bước 2 — Cài Plugin vào Antigravity

Chạy lệnh cài đặt tự động để Antigravity nhận diện plugin, skill, rules và MCP server:

```bash
npm run install-plugin
```

Script này sẽ tự động:
1. Sao chép thư mục `plugin/` vào `~/.gemini/config/plugins/antigravity-muse/`.
2. Tạo file `~/.gemini/config/plugins/antigravity-muse/mcp_config.json` trỏ đúng tới đường dẫn tuyệt đối của `packages/mcp-bridge/dist/index.js` trên máy bạn.

> **Lưu ý:** Sau khi cài xong, mở mục **Customizations → Plugins → Antigravity Muse** trong Antigravity để kiểm tra plugin đang bật (hoặc mở một cuộc trò chuyện mới) để Antigravity khởi chạy MCP server ở cổng `127.0.0.1:41923`.

### Bước 3 — Nạp Extension vào Google Chrome

Bạn có thể nạp trực tiếp thư mục vừa build, **hoặc tải sẵn file `antigravity-extension.zip`** tại **[GitHub Releases](https://github.com/hoangnamtaichua-prog/antygravity-extension/releases/latest)** rồi giải nén ra.

1. Mở Google Chrome và vào địa chỉ `chrome://extensions`.
2. Bật công tắc **Chế độ dành cho nhà phát triển (Developer mode)** ở góc trên bên phải.
3. Bấm nút **Tải tiện ích đã giải nén (Load unpacked)** ở góc trên bên trái.
4. Chọn thư mục vừa giải nén hoặc thư mục đã build:
   ```text
   <thư-mục-repo>/packages/chrome-extension/dist
   ```

<p align="center">
  <img src="./docs/images/01-chrome-extensions.png" alt="Nạp extension Antigravity đã giải nén trên chrome://extensions với Developer mode bật" width="880" />
</p>

> **Tùy chọn — Đóng gói file `.zip` gọn nhẹ để gửi cho người khác:**
> Chạy `npm run package:extension` để xuất bản nén rút gọn (không kèm source map) tại `release/antigravity-extension.zip`.

---

## Sử dụng Side Panel & Multi-Profile ID

### Mở bảng điều khiển Side Panel

Bạn có thể mở Side Panel **Antigravity** bằng 1 trong 3 cách:
- Bấm vào biểu tượng **Antigravity** trên thanh công cụ Chrome (nên ghim ra thanh công cụ để tiện bấm).
- Nhấn phím tắt **`Alt+Shift+C`** trên bất kỳ trang web nào (tự động đính kèm tab đang xem).
- Chuột phải vào trang web (hoặc đoạn chữ đang bôi đen) → **Hỏi Antigravity về trang này (Ask Antigravity about this page)**.

Ngay khi mở, Side Panel sẽ tự động ghép nối (auto-pair) với local bridge tại `127.0.0.1:41923` và chuyển trạng thái sang **Connected** màu xanh lá.

<p align="center">
  <img src="./docs/images/02-sidepanel-dark.png" alt="Giao diện Side Panel chế độ tối hiển thị Multi-Profile ID, Tab đang điều khiển và Hàng đợi tác vụ" width="400" />
  &nbsp;&nbsp;
  <img src="./docs/images/03-sidepanel-settings-light.png" alt="Giao diện Side Panel chế độ sáng hiển thị phần Cài đặt Bridge & Danh sách chặn URL" width="400" />
</p>

### Chạy nhiều Chrome Profile cùng lúc (Không lo mở nhầm profile)

Nếu bạn mở nhiều profile Chrome trên cùng một máy (ví dụ: **Work**, **Personal**, hoặc nhiều nick/page khác nhau):

1. Vào `chrome://extensions` ở **từng Chrome profile** và nạp cùng thư mục `packages/chrome-extension/dist`.
2. Mỗi profile tự sinh một mã **Profile ID** cố định riêng biệt (dạng `agp_8a3f9c12`), lưu độc lập trong `chrome.storage.local` của từng profile.
3. Trong thẻ **This Chrome Profile** trên Side Panel:
   - Đặt **Label** gợi nhớ (ví dụ `Work`, `Personal`, `Page FB`) rồi bấm **Save**.
   - Bấm **Copy ID** để sao chép nhanh mã `agp_8a3f9c12`.
   - Có thể bấm **Pin Default** (`★ Default`) nếu muốn chọn 1 profile làm mặc định.
4. Dán mã vào câu lệnh chat với Antigravity:
   > *"Dùng profile `agp_8a3f9c12` mở GitHub và kiểm tra các issue đang mở."*
   > *"Vào tab Facebook ở profile `Work` để kiểm tra trang..."*

**Cơ chế chống mở nhầm khi có ≥ 2 profile kết nối:**
- `browser_list_tabs` gộp danh sách tab từ tất cả profile đang nối và gắn sẵn `profileId` + `profileName` cho từng tab.
- Mọi thao tác chỉ định `tabId` đều tự động định tuyến về đúng profile sở hữu tab đó.
- Khi gọi `browser_open_tab` mà không truyền `profileId` (trong khi có nhiều profile đang chạy và chưa ghim mặc định), bridge sẽ **báo lỗi kèm danh sách `profileId` đang kết nối** thay vì tự ý mở nhầm sang profile khác.

---

## Điều khiển trực tiếp & Cơ chế Human Takeover

### Chế độ AI đang làm việc (Working Mode)

Khi Antigravity mở hoặc tương tác trên một tab, tab đó tự động được gom vào nhóm **`Antigravity`** (màu xanh dương) và hiển thị lớp phủ Closed Shadow DOM (`popover="manual"`):
- **Viền phát sáng quanh màn hình** báo hiệu tab đang được AI điều khiển.
- **Thanh notch trên đỉnh** hiển thị thao tác hiện tại (ví dụ *Clicking element*, *Reading page structure*) kèm nút **`×`** để ngắt kết nối.
- **Con trỏ chuột ảo** di chuyển mượt tới đúng phần tử trước khi click.
- **Lớp khiên (Shield)** tránh bấm nhầm trong lúc AI đang thao tác.

<p align="center">
  <img src="./docs/images/04-overlay-working.png" alt="Lớp phủ Antigravity khi đang làm việc với viền phát sáng, thanh trạng thái và con trỏ chuột ảo" width="900" />
</p>

### Chế độ Giành lại quyền điều khiển (Human Takeover Mode)

Bạn luôn làm chủ hoàn toàn trình duyệt ở mọi thời điểm:
- **Chủ động giành quyền:** Click vào bất kỳ vị trí nào trên trang (hoặc nhấn phím **`Esc`**) để tạm dừng AI ngay lập tức.
- **AI chủ động nhường quyền:** Khi gặp bước đăng nhập, xác thực 2FA, CAPTCHA hoặc thanh toán, Antigravity sẽ gọi `browser_request_human_takeover(tabId, reason)`, đưa tab lên trước và chờ bạn xử lý.
- Thanh notch tự chuyển thành dạng viên thuốc nổi: **`You're in control · [lý do] · [Done] [×]`**.
- Sau khi thao tác tay xong, bấm **`Done`** để giao lại quyền cho AI chạy tiếp — hoặc bấm **`×`** (hoặc kéo tab ra khỏi nhóm `Antigravity`) để ngắt kết nối hoàn toàn.

<p align="center">
  <img src="./docs/images/05-overlay-takeover.png" alt="Lớp phủ Human Takeover hiển thị trạng thái You're in control và nút Done" width="900" />
</p>

---

## Danh sách đầy đủ 26 MCP Tools

Tất cả các tool thao tác trên tab đều hỗ trợ tham số tùy chọn `profileId` (nhận mã `agp_xxxxxxxx` hoặc tên Label duy nhất).

| Nhóm | Tên Tool | Mô tả |
| :--- | :--- | :--- |
| **Trạng thái & Profile** | `browser_status` | Xem trạng thái bridge, danh sách profile, tab đang điều khiển, task hàng đợi và log |
| | `browser_list_profiles` | Liệt kê mọi Chrome profile đang nối (`profileId`, `profileName`, `isDefault`) |
| | `browser_set_default_profile` | Ghim (hoặc bỏ ghim) `profileId` mặc định trên bridge |
| **Quản lý Tab** | `browser_list_tabs` | Liệt kê tab đang mở trên tất cả profile (hoặc theo 1 `profileId`) |
| | `browser_open_tab` | Mở tab mới trong nhóm `Antigravity` và điều hướng tới URL |
| | `browser_disconnect_tab` | Ngắt debugger & ẩn overlay nhưng vẫn giữ tab mở cho người dùng |
| | `browser_close_tab` | Ngắt kết nối và đóng tab đang điều khiển |
| **Điều hướng** | `browser_navigate` | Điều hướng tab tới URL `http(s)://` (đã kiểm duyệt blocklist) |
| | `browser_go_back` / `browser_go_forward` | Quay lại / tiến tới trong lịch sử trang |
| | `browser_reload` | Tải lại trang (tùy chọn `ignoreCache`) |
| **Đọc & Quan sát** | `browser_get_ax_tree` | Trích xuất cây Accessibility gọn nhẹ có mã `[e1]..[eN]` và tọa độ `@(x,y)` |
| | `browser_screenshot` | Chụp màn hình vùng nhìn thấy hoặc toàn trang (trả về ảnh JPEG/PNG cho AI xem) |
| | `browser_evaluate` | Chạy biểu thức JavaScript trên trang và trả về kết quả JSON |
| | `browser_wait_for` | Đợi tới khi đoạn chữ hoặc CSS selector xuất hiện trên trang |
| **Tương tác** | `browser_click` | Di chuyển con trỏ ảo & click theo `elementId` hoặc tọa độ `(x, y)` |
| | `browser_hover` | Di chuột tới `elementId` hoặc tọa độ `(x, y)` |
| | `browser_type` | Click/focus vào `elementId` (nếu có), tùy chọn xóa cũ, gõ văn bản, tùy chọn Enter |
| | `browser_press_key` | Nhấn phím (`Enter`, `Tab`, `Escape`...) kèm phím bổ trợ (`Control`, `Shift`, `Alt`, `Meta`) |
| | `browser_scroll` | Cuộn trang theo hướng (`up`/`down`/`left`/`right`) hoặc số pixel |
| | `browser_select_option` | Chọn giá trị trong thẻ `<select>` theo `elementId` |
| | `browser_upload_file` | Đính kèm 1 hoặc nhiều file local vào `<input type="file">` qua `DOM.setFileInputFiles` (hỗ trợ Light DOM, Shadow DOM, iframe cùng origin mà không bật hộp thoại OS) |
| **Human-in-the-Loop** | `browser_request_human_takeover` | Tạm dừng tab nhường người dùng đăng nhập/2FA/CAPTCHA/thanh toán, đợi đến khi bấm **Done** |
| | `browser_finish_task` | Chuyển overlay sang trạng thái hoàn tất (`finished`) kèm tóm tắt ngắn |
| **Hàng đợi Side Panel** | `browser_get_pending_tasks` | Đọc danh sách task người dùng gửi từ Chrome Side Panel |
| | `browser_update_task` | Cập nhật trạng thái (`running`, `completed`, `failed`) & kết quả cho task |

---

## Mô hình bảo mật & quyền riêng tư

- **Chỉ chạy nội bộ (Localhost Only):** Bridge chỉ bind vào `127.0.0.1:41923` (đổi được qua biến môi trường `AGY_MUSE_PORT` hoặc file `~/.gemini/antigravity-muse/config.json`).
- **Xác thực Token & Origin:** Tự sinh Bearer token ngẫu nhiên 24-byte hex khi chạy lần đầu (`chmod 600`). Mọi yêu cầu HTTP/WebSocket có `Origin` bắt đầu bằng `http://` hoặc `https://` đều bị từ chối `403 Forbidden`, ngăn chặn lỗ hổng CSWSH từ các trang web lạ.
- **Ghép nối an toàn 1 chạm:** Endpoint `POST /pair` chỉ chấp nhận kết nối từ `chrome-extension://` hoặc có header tùy chỉnh `X-Antigravity-Muse-Client: chrome-extension` không phải `cross-site` — các trang web thường không thể giả mạo.
- **Kiểm duyệt URL & Danh sách chặn (Blocklist):** Chặn cứng các scheme `chrome://`, `chrome-extension://`, `edge://`, `file://`, `javascript:`, `data:` và hỗ trợ danh sách chặn tùy chỉnh (chuỗi hoặc `/regex/`) chỉnh trực tiếp trong mục **Bridge & Safety Settings** (mặc định chặn trang đăng nhập Google, PayPal, Stripe, checkout, ngân hàng, trình quản lý mật khẩu).
- **Quy tắc an toàn cho Agent (`plugin/rules/AGENTS.md`):** Bắt buộc Antigravity không tự vượt qua login/2FA/CAPTCHA/thanh toán và phải hỏi xác nhận trước các hành động không thể hoàn tác.

---

## Cấu trúc mã nguồn

```text
antygravity-extension/
├── packages/
│   ├── shared/              # Kiểu giao thức Wire, kiểm duyệt URL/blocklist, bộ rút gọn AXTree
│   ├── mcp-bridge/          # MCP Server (stdio), HTTP/WS Hub đa profile, client ConversationService
│   └── chrome-extension/    # Extension MV3 (lõi CDP 1.3, overlay, side panel, offscreen keepalive)
├── plugin/                  # Template plugin Antigravity (plugin.json, SKILL.md, AGENTS.md, logo)
├── scripts/
│   ├── install-plugin.mjs   # Tự động cài plugin & ghi đường dẫn MCP local
│   └── package-extension.mjs# Đóng gói bản .zip rút gọn không kèm source map
└── docs/images/             # Ảnh chụp màn hình minh họa cho tài liệu
```

---

## Khắc phục sự cố thường gặp

| Hiện tượng | Nguyên nhân & Cách xử lý |
| :--- | :--- |
| Side Panel báo **`Bridge offline — waiting for Antigravity…`** | Kiểm tra đã chạy `npm run install-plugin`, bật plugin **Antigravity Muse** trong Antigravity và khởi tạo ít nhất một cuộc hội thoại để Antigravity chạy MCP server. Nếu muốn chạy độc lập để test, chạy `node packages/mcp-bridge/dist/index.js --daemon`. |
| Lỗi **`Multiple Chrome profiles are connected`** khi gọi `browser_open_tab` | Dán mã `profileId` (lấy bằng nút **Copy ID** ở thẻ **This Chrome Profile**) vào câu lệnh, hoặc bấm **Pin Default** trên profile bạn hay dùng nhất. |
| Extension chưa nhận bản cập nhật mới sau khi `npm run build` | Mở `chrome://extensions` trên **tất cả các Chrome profile** đang cài extension và bấm **Tải lại (↻)**. Nếu có sửa phần `mcp-bridge`, tắt rồi bật lại plugin trong Antigravity để khởi động lại tiến trình MCP. |
| Chrome hiện thanh *"Antigravity started debugging this browser"* | Đây là thanh thông báo bảo mật chuẩn của Chrome khi `chrome.debugger` (CDP 1.3) đang gắn vào tab. Nếu lỡ bấm **Hủy (Cancel)**, popup xác nhận sẽ hiện lên để bạn chọn **Keep working** hoặc **Disconnect tab**. |
| Báo lỗi URL bị chặn bởi safety policy | Mở **Bridge & Safety Settings → Blocked URL Patterns** trong Side Panel để xem hoặc điều chỉnh quy tắc chặn tên miền tương ứng. |

---

## Giấy phép

Dự án này được phát hành theo **[PolyForm Noncommercial License 1.0.0](./LICENSE)** (`PolyForm-Noncommercial-1.0.0` — **Chỉ sử dụng phi thương mại**):

- **Được phép:** Sử dụng cá nhân, học tập, nghiên cứu, thử nghiệm, dự án phi lợi nhuận và tổ chức giáo dục/phi thương mại.
- **Không được phép (khi chưa có giấy phép thương mại riêng từ tác giả):** Sử dụng cho mục đích kinh doanh/thương mại, bán lại, đóng gói vào sản phẩm thu phí hoặc cung cấp dịch vụ có thu tiền (SaaS).
- **Thông báo bắt buộc:** Mọi bản sao hoặc bản chỉnh sửa phải giữ nguyên file giấy phép và dòng `Required Notice: Copyright (c) 2026 hoangnamtaichua-prog (https://github.com/hoangnamtaichua-prog/antygravity-extension)`.
- **Cấp phép thương mại:** Nếu bạn hoặc doanh nghiệp muốn sử dụng cho mục đích thương mại, vui lòng liên hệ tác giả:
  - Email: [hoangnamtaichua@gmail.com](mailto:hoangnamtaichua@gmail.com)
  - Telegram: [@jin_1608](https://t.me/jin_1608)
