// Live sites on a canvas board for Windows: WebView2 composition views hosted
// behind Electrobun's transparent main WebView2 via a non-topmost DirectComposition
// target (CreateTargetForHwnd(hwnd, FALSE)) so Excalidraw strokes draw on top.

#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif

#include <windows.h>
#include <windowsx.h>
#include <dcomp.h>
#include <objbase.h>
#include <shellapi.h>
#include <shlobj.h>

#include <algorithm>
#include <atomic>
#include <cmath>
#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <deque>
#include <functional>
#include <memory>
#include <mutex>
#include <string>
#include <unordered_map>
#include <vector>

#include "webview2_min.h"

namespace {

constexpr UINT WM_GLASSRUNE_TASK = WM_APP + 0x521;
constexpr UINT_PTR kTimerBase = 0x47520000;
constexpr double kMinScrollbarScale = 0.75;
// Chromium floors WebView2 ZoomFactor at 0.25; smaller scales render at 0.25 and scale via DComp.
constexpr double kMinZoomFactor = 0.25;
constexpr int kMaxJsonDepth = 32;
constexpr size_t kMaxWebMessageBytes = 4096;
constexpr size_t kMaxSnapshotBytes = 16 * 1024 * 1024;

// Strings passed to callbacks are heap-allocated via _strdup and freed by Bun with glassrune_free.
using EventCallback = void (*)(void *hwndPtr, char *json);
using SnapshotCallback = void (*)(uint32_t requestId, char *dataUrl);

const wchar_t *const kPostScript =
    L"addEventListener('message',({data})=>{const m=data?.['twttr.embed'];"
    L"if(m?.method==='twttr.private.resize')"
    L"chrome.webview.postMessage(JSON.stringify({type:'height',height:Number(m.params?.[0]?.height)||0}))})";

const wchar_t *const kVideoScript =
    L"for(const e of['play','pause','ended'])"
    L"addEventListener(e,({target})=>{if(target instanceof HTMLMediaElement)"
    L"chrome.webview.postMessage(JSON.stringify({type:'playing',playing:e==='play'}))},true)";

const wchar_t *const kToggleVideo =
    L"(()=>{const p=document.getElementById('movie_player');if(!p?.playVideo)return;"
    L"[1,3].includes(p.getPlayerState())?p.pauseVideo():p.playVideo()})()";

// -- COM helpers --

template <typename T>
class ComPtr {
 public:
  ComPtr() = default;
  ~ComPtr() { reset(); }
  ComPtr(const ComPtr &other) : ptr_(other.ptr_) {
    if (ptr_) ptr_->AddRef();
  }
  ComPtr &operator=(const ComPtr &other) {
    if (this != &other) {
      reset();
      ptr_ = other.ptr_;
      if (ptr_) ptr_->AddRef();
    }
    return *this;
  }
  ComPtr(ComPtr &&other) noexcept : ptr_(other.ptr_) { other.ptr_ = nullptr; }
  ComPtr &operator=(ComPtr &&other) noexcept {
    if (this != &other) {
      reset();
      ptr_ = other.ptr_;
      other.ptr_ = nullptr;
    }
    return *this;
  }
  void reset() {
    if (ptr_) {
      ptr_->Release();
      ptr_ = nullptr;
    }
  }
  T *get() const { return ptr_; }
  T *operator->() const { return ptr_; }
  explicit operator bool() const { return ptr_ != nullptr; }
  T **put() {
    reset();
    return &ptr_;
  }
  void **put_void() {
    reset();
    return reinterpret_cast<void **>(&ptr_);
  }

 private:
  T *ptr_ = nullptr;
};

template <typename Iface, typename A, typename Fn>
class ComHandler1 final : public Iface {
 public:
  explicit ComHandler1(Fn fn) : fn_(std::move(fn)) {}
  HRESULT STDMETHODCALLTYPE QueryInterface(REFIID riid, void **ppv) override {
    if (!ppv) return E_POINTER;
    if (riid == __uuidof(IUnknown) || riid == __uuidof(Iface)) {
      *ppv = static_cast<Iface *>(this);
      AddRef();
      return S_OK;
    }
    *ppv = nullptr;
    return E_NOINTERFACE;
  }
  ULONG STDMETHODCALLTYPE AddRef() override { return ++refs_; }
  ULONG STDMETHODCALLTYPE Release() override {
    ULONG n = --refs_;
    if (n == 0) delete this;
    return n;
  }
  HRESULT STDMETHODCALLTYPE Invoke(A a) override { return fn_(a); }

 private:
  std::atomic<ULONG> refs_{1};
  Fn fn_;
};

template <typename Iface, typename A, typename B, typename Fn>
class ComHandler2 final : public Iface {
 public:
  explicit ComHandler2(Fn fn) : fn_(std::move(fn)) {}
  HRESULT STDMETHODCALLTYPE QueryInterface(REFIID riid, void **ppv) override {
    if (!ppv) return E_POINTER;
    if (riid == __uuidof(IUnknown) || riid == __uuidof(Iface)) {
      *ppv = static_cast<Iface *>(this);
      AddRef();
      return S_OK;
    }
    *ppv = nullptr;
    return E_NOINTERFACE;
  }
  ULONG STDMETHODCALLTYPE AddRef() override { return ++refs_; }
  ULONG STDMETHODCALLTYPE Release() override {
    ULONG n = --refs_;
    if (n == 0) delete this;
    return n;
  }
  HRESULT STDMETHODCALLTYPE Invoke(A a, B b) override { return fn_(a, b); }

 private:
  std::atomic<ULONG> refs_{1};
  Fn fn_;
};

template <typename Iface, typename A, typename Fn>
ComPtr<Iface> makeHandler1(Fn fn) {
  ComPtr<Iface> out;
  *out.put() = new ComHandler1<Iface, A, Fn>(std::move(fn));
  return out;
}

template <typename Iface, typename A, typename B, typename Fn>
ComPtr<Iface> makeHandler2(Fn fn) {
  ComPtr<Iface> out;
  *out.put() = new ComHandler2<Iface, A, B, Fn>(std::move(fn));
  return out;
}

// -- UTF-8 / JSON / Base64 helpers --

std::wstring toWide(const std::string &s) {
  if (s.empty()) return {};
  int n = MultiByteToWideChar(CP_UTF8, 0, s.data(), static_cast<int>(s.size()), nullptr, 0);
  if (n <= 0) return {};
  std::wstring out(static_cast<size_t>(n), L'\0');
  MultiByteToWideChar(CP_UTF8, 0, s.data(), static_cast<int>(s.size()), out.data(), n);
  return out;
}

std::string toUtf8(const wchar_t *ws) {
  if (!ws || !*ws) return {};
  int wlen = static_cast<int>(wcslen(ws));
  int n = WideCharToMultiByte(CP_UTF8, 0, ws, wlen, nullptr, 0, nullptr, nullptr);
  if (n <= 0) return {};
  std::string out(static_cast<size_t>(n), '\0');
  if (WideCharToMultiByte(CP_UTF8, 0, ws, wlen, out.data(), n, nullptr, nullptr) <= 0) return {};
  return out;
}

std::string jsonEscape(const std::string &s) {
  std::string out = "\"";
  for (unsigned char c : s) {
    switch (c) {
      case '"': out += "\\\""; break;
      case '\\': out += "\\\\"; break;
      case '\b': out += "\\b"; break;
      case '\f': out += "\\f"; break;
      case '\n': out += "\\n"; break;
      case '\r': out += "\\r"; break;
      case '\t': out += "\\t"; break;
      default:
        if (c < 0x20) {
          char buf[8];
          snprintf(buf, sizeof(buf), "\\u%04x", c);
          out += buf;
        } else {
          out.push_back(static_cast<char>(c));
        }
    }
  }
  out.push_back('"');
  return out;
}

std::string base64Encode(const uint8_t *data, size_t len) {
  static constexpr char kTable[] =
      "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  std::string out;
  out.reserve(((len + 2) / 3) * 4);
  for (size_t i = 0; i < len; i += 3) {
    uint32_t v = static_cast<uint32_t>(data[i]) << 16;
    if (i + 1 < len) v |= static_cast<uint32_t>(data[i + 1]) << 8;
    if (i + 2 < len) v |= static_cast<uint32_t>(data[i + 2]);
    out.push_back(kTable[(v >> 18) & 63]);
    out.push_back(kTable[(v >> 12) & 63]);
    out.push_back(i + 1 < len ? kTable[(v >> 6) & 63] : '=');
    out.push_back(i + 2 < len ? kTable[v & 63] : '=');
  }
  return out;
}

bool isWebUrl(const std::wstring &url) {
  if (url.size() >= 7 && _wcsnicmp(url.c_str(), L"http://", 7) == 0) return true;
  if (url.size() >= 8 && _wcsnicmp(url.c_str(), L"https://", 8) == 0) return true;
  return false;
}

std::wstring urlHost(const std::wstring &url) {
  size_t pos = url.find(L"://");
  if (pos == std::wstring::npos) return {};
  pos += 3;
  size_t end = url.find_first_of(L"/:?#", pos);
  std::wstring host = url.substr(pos, end == std::wstring::npos ? std::wstring::npos : end - pos);
  std::transform(host.begin(), host.end(), host.begin(), ::towlower);
  return host;
}

// -- Minimal JSON parser for sync payloads --

struct JsonVal {
  enum Type { Null, Bool, Num, Str, Arr, Obj } type = Null;
  bool b = false;
  double num = 0;
  std::string str;
  std::vector<JsonVal> arr;
  std::unordered_map<std::string, JsonVal> obj;

  const JsonVal *get(const char *k) const {
    if (type != Obj) return nullptr;
    auto it = obj.find(k);
    return it == obj.end() ? nullptr : &it->second;
  }
  double asNum(double fallback = 0) const { return type == Num ? num : fallback; }
  std::string asStr() const { return type == Str ? str : std::string(); }
};

class JsonParser {
 public:
  explicit JsonParser(const char *s) : p_(s) {}
  bool parse(JsonVal &out) {
    skip();
    return value(out, 0);
  }

 private:
  const char *p_;
  void skip() {
    while (*p_ == ' ' || *p_ == '\t' || *p_ == '\r' || *p_ == '\n') ++p_;
  }
  bool value(JsonVal &out, int depth) {
    if (depth > kMaxJsonDepth) return false;
    skip();
    if (*p_ == '{') return object(out, depth + 1);
    if (*p_ == '[') return array(out, depth + 1);
    if (*p_ == '"') {
      out.type = JsonVal::Str;
      return string(out.str);
    }
    if (strncmp(p_, "true", 4) == 0) {
      p_ += 4;
      out.type = JsonVal::Bool;
      out.b = true;
      return true;
    }
    if (strncmp(p_, "false", 5) == 0) {
      p_ += 5;
      out.type = JsonVal::Bool;
      out.b = false;
      return true;
    }
    if (strncmp(p_, "null", 4) == 0) {
      p_ += 4;
      out.type = JsonVal::Null;
      return true;
    }
    char *end = nullptr;
    double n = strtod(p_, &end);
    if (end == p_) return false;
    p_ = end;
    out.type = JsonVal::Num;
    out.num = n;
    return true;
  }
  static void appendUtf8(std::string &out, uint32_t cp) {
    if (cp < 0x80) {
      out.push_back(static_cast<char>(cp));
    } else if (cp < 0x800) {
      out.push_back(static_cast<char>(0xC0 | (cp >> 6)));
      out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
    } else if (cp < 0x10000) {
      out.push_back(static_cast<char>(0xE0 | (cp >> 12)));
      out.push_back(static_cast<char>(0x80 | ((cp >> 6) & 0x3F)));
      out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
    } else {
      out.push_back(static_cast<char>(0xF0 | (cp >> 18)));
      out.push_back(static_cast<char>(0x80 | ((cp >> 12) & 0x3F)));
      out.push_back(static_cast<char>(0x80 | ((cp >> 6) & 0x3F)));
      out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
    }
  }
  bool parseHex4(uint32_t &v) {
    v = 0;
    for (int i = 0; i < 4; ++i) {
      char c = p_[i];
      v <<= 4;
      if (c >= '0' && c <= '9') v |= static_cast<uint32_t>(c - '0');
      else if (c >= 'a' && c <= 'f') v |= static_cast<uint32_t>(c - 'a' + 10);
      else if (c >= 'A' && c <= 'F') v |= static_cast<uint32_t>(c - 'A' + 10);
      else return false;
    }
    p_ += 4;
    return true;
  }
  bool string(std::string &out) {
    if (*p_ != '"') return false;
    ++p_;
    out.clear();
    while (*p_ && *p_ != '"') {
      if (*p_ == '\\') {
        ++p_;
        switch (*p_++) {
          case '"': out.push_back('"'); break;
          case '\\': out.push_back('\\'); break;
          case '/': out.push_back('/'); break;
          case 'b': out.push_back('\b'); break;
          case 'f': out.push_back('\f'); break;
          case 'n': out.push_back('\n'); break;
          case 'r': out.push_back('\r'); break;
          case 't': out.push_back('\t'); break;
          case 'u': {
            uint32_t cp = 0;
            if (!parseHex4(cp)) return false;
            if (cp >= 0xD800 && cp <= 0xDBFF && p_[0] == '\\' && p_[1] == 'u') {
              p_ += 2;
              uint32_t lo = 0;
              if (!parseHex4(lo) || lo < 0xDC00 || lo > 0xDFFF) return false;
              cp = 0x10000 + (((cp - 0xD800) << 10) | (lo - 0xDC00));
            }
            appendUtf8(out, cp);
            break;
          }
          default: return false;
        }
      } else {
        out.push_back(*p_++);
      }
    }
    if (*p_ != '"') return false;
    ++p_;
    return true;
  }
  bool array(JsonVal &out, int depth) {
    ++p_;
    out.type = JsonVal::Arr;
    skip();
    if (*p_ == ']') {
      ++p_;
      return true;
    }
    while (*p_) {
      JsonVal elem;
      if (!value(elem, depth)) return false;
      out.arr.push_back(std::move(elem));
      skip();
      if (*p_ == ',') {
        ++p_;
        continue;
      }
      if (*p_ == ']') {
        ++p_;
        return true;
      }
      return false;
    }
    return false;
  }
  bool object(JsonVal &out, int depth) {
    ++p_;
    out.type = JsonVal::Obj;
    skip();
    if (*p_ == '}') {
      ++p_;
      return true;
    }
    while (*p_) {
      skip();
      std::string key;
      if (!string(key)) return false;
      skip();
      if (*p_ != ':') return false;
      ++p_;
      JsonVal val;
      if (!value(val, depth)) return false;
      out.obj.emplace(std::move(key), std::move(val));
      skip();
      if (*p_ == ',') {
        ++p_;
        continue;
      }
      if (*p_ == '}') {
        ++p_;
        return true;
      }
      return false;
    }
    return false;
  }
};

// -- Data structures --

struct RectD {
  double x = 0, y = 0, width = 0, height = 0;
};

struct SiteSpec {
  std::string id;
  std::string url;
  std::string referrer;
  RectD rect;
  double scale = 1.0;
  double radius = 0;
};

struct WindowSites;

struct Site {
  std::string id;
  std::string address;
  std::wstring urlW;
  std::wstring referrerW;
  WindowSites *owner = nullptr;
  UINT_PTR timerId = 0;

  // Outer visual holds offset + rounded clip (never scaled); contentVisual holds
  // scaleTransform + WebView2 target so offset and clip stay exact during zooms.
  ComPtr<IDCompositionVisual> visual;
  ComPtr<IDCompositionVisual> contentVisual;
  ComPtr<IDCompositionRectangleClip> clip;
  ComPtr<IDCompositionScaleTransform> scaleTransform;
  ComPtr<ICoreWebView2CompositionController> compController;
  ComPtr<ICoreWebView2Controller> controller;
  ComPtr<ICoreWebView2> webview;

  RECT physFrame{0, 0, 0, 0};
  int settledW = 0;
  int settledH = 0;
  int settledRenderW = 0;
  int settledRenderH = 0;
  double scale = 1.0;
  double settledScale = 0.0;
  double settledZoom = 1.0;
  double radius = -1.0;
  bool hidden = true;
  bool loaded = false;
  bool ready = false;
  bool creating = false;
  bool closed = false;
  bool playOnLoad = false;
  bool needsSettle = false;
  bool scrollbarsHidden = false;
  bool hasEverSettled = false;
  HCURSOR cursor = nullptr;

  void applyContentScale(int w, int h);
  void placeAt(RECT frame, double nextScale, double nextRadius, bool nextHidden);
  void settle();
  void applyScrollbarState(bool force = false);
  void reload();
  void toggleVideo();
  void capturePreviewFallback(uint32_t requestId, SnapshotCallback cb);
  void snapshot(int width, uint32_t requestId, SnapshotCallback cb);
  void close();
};

struct WindowSites {
  HWND hwnd = nullptr;
  WNDPROC origProc = nullptr;
  EventCallback onEvent = nullptr;
  SnapshotCallback onSnapshot = nullptr;

  ComPtr<IDCompositionDevice> dcomp;
  ComPtr<IDCompositionTarget> target;
  ComPtr<IDCompositionVisual> rootVisual;
  ComPtr<IDCompositionRectangleClip> rootClip;
  ComPtr<ICoreWebView2Environment3> env3;
  bool envRequested = false;

  std::unordered_map<std::string, std::shared_ptr<Site>> views;
  std::vector<std::string> lastOrder;
  std::vector<std::shared_ptr<Site>> pendingCreate;
  std::weak_ptr<Site> active;
  std::atomic<bool> hasActive{false};
  RECT clipPhys{0, 0, 0, 0};
  bool hasClip = false;
  std::vector<RECT> coveredPhys;
  std::string lastSyncJson;
  bool pressed = false;
  bool trackingMouse = false;
  HWND inputHwnd = nullptr;
  UINT_PTR nextTimerOffset = 1;
  std::mutex taskMu;
  std::deque<std::function<void()>> pendingTasks;

  double dpiScale() const {
    UINT dpi = GetDpiForWindow(hwnd);
    return dpi > 0 ? static_cast<double>(dpi) / 96.0 : 1.0;
  }

  RECT toPhys(const RectD &r) const {
    double d = dpiScale();
    RECT out;
    out.left = static_cast<LONG>(std::lround(r.x * d));
    out.top = static_cast<LONG>(std::lround(r.y * d));
    out.right = static_cast<LONG>(std::lround((r.x + r.width) * d));
    out.bottom = static_cast<LONG>(std::lround((r.y + r.height) * d));
    return out;
  }

  void emitJson(const std::string &json) {
    if (onEvent && hwnd) onEvent(hwnd, _strdup(json.c_str()));
  }

  void emitSimple(const char *type, const std::string &id) {
    emitJson(std::string("{\"type\":") + jsonEscape(type) + ",\"id\":" + jsonEscape(id) + "}");
  }

  bool initDComp();
  void ensureEnv();
  void createSiteController(const std::shared_ptr<Site> &site);
  void sync(const JsonVal &msg);
  void activate(const std::shared_ptr<Site> &site);
  void ensureInputWindow();
  void updateInputWindow();
  LRESULT handleInputMsg(HWND h, UINT msg, WPARAM wParam, LPARAM lParam);
  bool handleTimer(UINT_PTR timerId);
  void notifyPositionChanged();
  void drainTasks();
  void destroy();
};

std::mutex g_mu;
std::unordered_map<HWND, WindowSites *> g_windows;

// Shared WebView2 loader lookup
CreateCoreWebView2EnvironmentWithOptionsFn loadWebView2Creator() {
  static CreateCoreWebView2EnvironmentWithOptionsFn fn = nullptr;
  static std::once_flag once;
  std::call_once(once, [] {
    HMODULE mod = GetModuleHandleW(L"WebView2Loader.dll");
    if (!mod) mod = LoadLibraryW(L"WebView2Loader.dll");
    if (!mod) {
      wchar_t exePath[MAX_PATH] = {};
      if (GetModuleFileNameW(nullptr, exePath, MAX_PATH)) {
        std::wstring dir(exePath);
        size_t slash = dir.find_last_of(L"\\/");
        if (slash != std::wstring::npos) {
          dir.resize(slash + 1);
          mod = LoadLibraryW((dir + L"WebView2Loader.dll").c_str());
        }
      }
    }
    if (mod) {
      fn = reinterpret_cast<CreateCoreWebView2EnvironmentWithOptionsFn>(
          GetProcAddress(mod, "CreateCoreWebView2EnvironmentWithOptions"));
    }
  });
  return fn;
}

std::wstring siteUserDataDir() {
  PWSTR localAppData = nullptr;
  std::wstring base;
  if (SUCCEEDED(SHGetKnownFolderPath(FOLDERID_LocalAppData, 0, nullptr, &localAppData)) &&
      localAppData) {
    base = localAppData;
    CoTaskMemFree(localAppData);
  }
  if (base.empty()) {
    wchar_t tmp[MAX_PATH] = {};
    GetTempPathW(MAX_PATH, tmp);
    base = tmp;
  }
  std::wstring dir = base + L"\\Glassrune";
  CreateDirectoryW(dir.c_str(), nullptr);
  dir += L"\\site-views";
  CreateDirectoryW(dir.c_str(), nullptr);
  return dir;
}

// -- Site methods --

void Site::applyScrollbarState(bool force) {
  if (!webview || closed) return;
  bool hide = scale < kMinScrollbarScale;
  if (!force && hide == scrollbarsHidden) return;
  scrollbarsHidden = hide;
  // Native Blink CDP toggle bypasses page CSP and hides oversized scrollbars when zoomed out.
  webview->CallDevToolsProtocolMethod(L"Emulation.setScrollbarsHidden",
                                      hide ? L"{\"hidden\":true}" : L"{\"hidden\":false}",
                                      nullptr);
}

void Site::applyContentScale(int w, int h) {
  if (!contentVisual || !scaleTransform) return;
  if (settledRenderW <= 0 || settledRenderH <= 0 || w <= 0 || h <= 0) {
    contentVisual->SetTransform(static_cast<IDCompositionTransform *>(nullptr));
    return;
  }
  float sx = static_cast<float>(w) / static_cast<float>(settledRenderW);
  float sy = static_cast<float>(h) / static_cast<float>(settledRenderH);
  if (std::abs(sx - 1.0f) < 0.0005f && std::abs(sy - 1.0f) < 0.0005f) {
    contentVisual->SetTransform(static_cast<IDCompositionTransform *>(nullptr));
    return;
  }
  scaleTransform->SetCenterX(0.0f);
  scaleTransform->SetCenterY(0.0f);
  scaleTransform->SetScaleX(sx);
  scaleTransform->SetScaleY(sy);
  contentVisual->SetTransform(scaleTransform.get());
}

void Site::placeAt(RECT frame, double nextScale, double nextRadius, bool nextHidden) {
  if (closed || !owner || !visual) return;
  int w = std::max<int>(0, frame.right - frame.left);
  int h = std::max<int>(0, frame.bottom - frame.top);
  double clampedScale = std::clamp(nextScale, 0.1, 5.0);
  bool first = !hasEverSettled;
  bool resized = std::abs(w - settledW) >= 1 || std::abs(h - settledH) >= 1 ||
                 std::abs(clampedScale - settledScale) >= 0.005;

  if (frame.left != physFrame.left || frame.top != physFrame.top ||
      frame.right != physFrame.right || frame.bottom != physFrame.bottom) {
    bool sizeChanged = (frame.right - frame.left) != (physFrame.right - physFrame.left) ||
                       (frame.bottom - frame.top) != (physFrame.bottom - physFrame.top);
    physFrame = frame;
    visual->SetOffsetX(static_cast<float>(frame.left));
    visual->SetOffsetY(static_cast<float>(frame.top));
    if (sizeChanged) radius = -1.0;
  }

  bool clipChanged = std::abs(nextRadius - radius) >= 0.25 || resized || first;
  if (clip && clipChanged) {
    radius = nextRadius;
    float r = static_cast<float>(std::max(0.0, nextRadius));
    clip->SetLeft(0.0f);
    clip->SetTop(0.0f);
    clip->SetRight(static_cast<float>(w));
    clip->SetBottom(static_cast<float>(h));
    clip->SetTopLeftRadiusX(r);
    clip->SetTopLeftRadiusY(r);
    clip->SetTopRightRadiusX(r);
    clip->SetTopRightRadiusY(r);
    clip->SetBottomLeftRadiusX(r);
    clip->SetBottomLeftRadiusY(r);
    clip->SetBottomRightRadiusX(r);
    clip->SetBottomRightRadiusY(r);
  }

  bool unhid = hidden && !nextHidden;
  if (hidden != nextHidden) {
    hidden = nextHidden;
    if (controller) controller->put_IsVisible(hidden ? FALSE : TRUE);
  }

  if (!resized && !first) {
    scale = clampedScale;
    if (needsSettle) {
      KillTimer(owner->hwnd, timerId);
      needsSettle = false;
      applyContentScale(w, h);
    }
    return;
  }

  scale = clampedScale;
  KillTimer(owner->hwnd, timerId);
  if (first || unhid) {
    settle();
    return;
  }
  if (hidden) {
    needsSettle = true;
    return;
  }
  applyContentScale(w, h);
  needsSettle = true;
  SetTimer(owner->hwnd, timerId, 150, nullptr);
}

void Site::settle() {
  if (closed || !owner) return;
  KillTimer(owner->hwnd, timerId);
  int w = std::max<int>(0, physFrame.right - physFrame.left);
  int h = std::max<int>(0, physFrame.bottom - physFrame.top);
  if (w <= 0 || h <= 0) return;
  if (!ready || !controller) {
    needsSettle = true;
    return;
  }
  needsSettle = false;
  hasEverSettled = true;
  double zoom = std::max(scale, kMinZoomFactor);
  double ratio = zoom / scale;
  int renderW = std::max<int>(1, static_cast<int>(std::lround(w * ratio)));
  int renderH = std::max<int>(1, static_cast<int>(std::lround(h * ratio)));
  settledW = w;
  settledH = h;
  settledRenderW = renderW;
  settledRenderH = renderH;
  settledScale = scale;
  settledZoom = zoom;
  applyScrollbarState();
  RECT bounds{0, 0, renderW, renderH};
  controller->put_Bounds(bounds);
  controller->put_ZoomFactor(zoom);
  applyContentScale(w, h);
  controller->put_IsVisible(hidden ? FALSE : TRUE);
  if (owner->dcomp) owner->dcomp->Commit();
}

void Site::reload() {
  if (closed) return;
  if (!webview) {
    if (!creating && owner) {
      auto it = owner->views.find(id);
      if (it != owner->views.end()) owner->createSiteController(it->second);
    }
    return;
  }
  if (loaded) {
    webview->Reload();
    return;
  }
  if (!referrerW.empty() && owner && owner->env3) {
    std::wstring cleanRef;
    cleanRef.reserve(referrerW.size());
    for (wchar_t ch : referrerW) {
      if (ch != L'\r' && ch != L'\n') cleanRef.push_back(ch);
    }
    ComPtr<ICoreWebView2_2> wv2;
    ComPtr<ICoreWebView2WebResourceRequest> req;
    std::wstring headers = L"Referer: " + cleanRef + L"\r\n";
    if (!cleanRef.empty() &&
        SUCCEEDED(webview->QueryInterface(__uuidof(ICoreWebView2_2), wv2.put_void())) &&
        SUCCEEDED(owner->env3->CreateWebResourceRequest(
            urlW.c_str(), L"GET", nullptr, headers.c_str(), req.put()))) {
      wv2->NavigateWithWebResourceRequest(req.get());
      return;
    }
  }
  webview->Navigate(urlW.c_str());
}

void Site::toggleVideo() {
  if (closed) return;
  if (!loaded || !webview) {
    playOnLoad = true;
    return;
  }
  webview->ExecuteScript(kToggleVideo, nullptr);
}

void Site::capturePreviewFallback(uint32_t requestId, SnapshotCallback cb) {
  if (!cb) return;
  if (closed || !loaded || !webview) {
    cb(requestId, nullptr);
    return;
  }
  ComPtr<IStream> stream;
  if (FAILED(CreateStreamOnHGlobal(nullptr, TRUE, stream.put())) || !stream) {
    cb(requestId, nullptr);
    return;
  }
  auto done = makeHandler1<ICoreWebView2CapturePreviewCompletedHandler, HRESULT>(
      [stream, requestId, cb](HRESULT hr) -> HRESULT {
        if (FAILED(hr)) {
          cb(requestId, nullptr);
          return S_OK;
        }
        STATSTG stat{};
        if (FAILED(stream->Stat(&stat, STATFLAG_NONAME)) || stat.cbSize.QuadPart == 0 ||
            stat.cbSize.QuadPart > kMaxSnapshotBytes) {
          cb(requestId, nullptr);
          return S_OK;
        }
        LARGE_INTEGER zero{};
        stream->Seek(zero, STREAM_SEEK_SET, nullptr);
        std::vector<uint8_t> bytes(static_cast<size_t>(stat.cbSize.QuadPart));
        ULONG read = 0;
        if (FAILED(stream->Read(bytes.data(), static_cast<ULONG>(bytes.size()), &read)) ||
            read == 0) {
          cb(requestId, nullptr);
          return S_OK;
        }
        std::string url = "data:image/jpeg;base64," + base64Encode(bytes.data(), read);
        cb(requestId, _strdup(url.c_str()));
        return S_OK;
      });
  if (FAILED(webview->CapturePreview(COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_JPEG,
                                     stream.get(), done.get()))) {
    cb(requestId, nullptr);
  }
}

void Site::snapshot(int width, uint32_t requestId, SnapshotCallback cb) {
  if (!cb) return;
  if (closed || !loaded || !webview || !owner) {
    cb(requestId, nullptr);
    return;
  }
  double dpi = owner->dpiScale();
  double denom = dpi * (settledZoom > 0 ? settledZoom : 1.0);
  double cssW = settledRenderW > 0 ? static_cast<double>(settledRenderW) / denom : 0.0;
  double cssH = settledRenderH > 0 ? static_cast<double>(settledRenderH) / denom : 0.0;
  if (cssW <= 0 || cssH <= 0) {
    capturePreviewFallback(requestId, cb);
    return;
  }
  double capScale = width > 0 ? std::clamp(static_cast<double>(width) / cssW, 0.25, 4.0) : 1.0;
  std::weak_ptr<Site> weakSite;
  auto it = owner->views.find(id);
  if (it != owner->views.end()) weakSite = it->second;

  auto runCapture = [weakSite, cssW, cssH, capScale, requestId, cb](double scrollX,
                                                                    double scrollY) {
    auto s = weakSite.lock();
    if (!s || s->closed || !s->webview) {
      cb(requestId, nullptr);
      return;
    }
    wchar_t params[320];
    swprintf_s(params,
               L"{\"format\":\"jpeg\",\"quality\":78,\"clip\":{\"x\":%.2f,\"y\":%.2f,"
               L"\"width\":%.2f,\"height\":%.2f,\"scale\":%.4f}}",
               scrollX, scrollY, cssW, cssH, capScale);
    auto done = makeHandler2<ICoreWebView2CallDevToolsProtocolMethodCompletedHandler, HRESULT,
                             LPCWSTR>(
        [weakSite, requestId, cb](HRESULT hr, LPCWSTR jsonW) -> HRESULT {
          if (SUCCEEDED(hr) && jsonW && *jsonW) {
            std::string json = toUtf8(jsonW);
            JsonVal parsed;
            if (JsonParser(json.c_str()).parse(parsed) && parsed.type == JsonVal::Obj) {
              if (auto *d = parsed.get("data"); d && d->type == JsonVal::Str && !d->str.empty() &&
                  d->str.size() <= kMaxSnapshotBytes) {
                std::string url = "data:image/jpeg;base64," + d->str;
                cb(requestId, _strdup(url.c_str()));
                return S_OK;
              }
            }
          }
          if (auto st = weakSite.lock(); st && !st->closed) {
            st->capturePreviewFallback(requestId, cb);
          } else {
            cb(requestId, nullptr);
          }
          return S_OK;
        });
    if (FAILED(s->webview->CallDevToolsProtocolMethod(L"Page.captureScreenshot", params,
                                                      done.get()))) {
      s->capturePreviewFallback(requestId, cb);
    }
  };

  // Query visual viewport scroll offset so scrolled pages capture what the user sees.
  auto metricsDone = makeHandler2<ICoreWebView2CallDevToolsProtocolMethodCompletedHandler,
                                  HRESULT, LPCWSTR>(
      [runCapture](HRESULT hr, LPCWSTR jsonW) -> HRESULT {
        double sx = 0.0, sy = 0.0;
        if (SUCCEEDED(hr) && jsonW && *jsonW) {
          std::string json = toUtf8(jsonW);
          JsonVal parsed;
          if (JsonParser(json.c_str()).parse(parsed) && parsed.type == JsonVal::Obj) {
            if (auto *vp = parsed.get("cssVisualViewport"); vp && vp->type == JsonVal::Obj) {
              if (auto *px = vp->get("pageX"); px && px->type == JsonVal::Num &&
                  std::isfinite(px->num) && px->num >= 0.0) {
                sx = px->num;
              }
              if (auto *py = vp->get("pageY"); py && py->type == JsonVal::Num &&
                  std::isfinite(py->num) && py->num >= 0.0) {
                sy = py->num;
              }
            }
          }
        }
        runCapture(sx, sy);
        return S_OK;
      });
  if (FAILED(webview->CallDevToolsProtocolMethod(L"Page.getLayoutMetrics", L"{}",
                                                 metricsDone.get()))) {
    capturePreviewFallback(requestId, cb);
  }
}

void Site::close() {
  if (closed) return;
  closed = true;
  if (owner && timerId) KillTimer(owner->hwnd, timerId);
  if (compController) compController->put_RootVisualTarget(nullptr);
  if (controller) controller->Close();
  webview.reset();
  controller.reset();
  compController.reset();
  if (visual && contentVisual) visual->RemoveVisual(contentVisual.get());
  if (owner && owner->rootVisual && visual) owner->rootVisual->RemoveVisual(visual.get());
  scaleTransform.reset();
  clip.reset();
  contentVisual.reset();
  visual.reset();
  owner = nullptr;
}

// -- WindowSites methods --

bool WindowSites::initDComp() {
  if (dcomp && target && rootVisual) return true;
  // Clear WS_CLIPCHILDREN on the top-level HWND so our non-topmost DComp visual tree
  // renders behind Electrobun's transparent main WebView2 child HWND.
  LONG_PTR style = GetWindowLongPtrW(hwnd, GWL_STYLE);
  if (style & WS_CLIPCHILDREN) {
    SetWindowLongPtrW(hwnd, GWL_STYLE, style & ~WS_CLIPCHILDREN);
    SetWindowPos(hwnd, nullptr, 0, 0, 0, 0,
                 SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED);
  }
  if (FAILED(DCompositionCreateDevice(nullptr, __uuidof(IDCompositionDevice), dcomp.put_void())))
    return false;
  if (FAILED(dcomp->CreateTargetForHwnd(hwnd, FALSE, target.put()))) return false;
  if (FAILED(dcomp->CreateVisual(rootVisual.put()))) return false;
  if (FAILED(dcomp->CreateRectangleClip(rootClip.put()))) return false;
  rootVisual->SetClip(rootClip.get());
  target->SetRoot(rootVisual.get());
  dcomp->Commit();
  return true;
}

void WindowSites::ensureEnv() {
  if (env3 || envRequested) return;
  auto createEnv = loadWebView2Creator();
  if (!createEnv) return;
  envRequested = true;
  std::wstring userData = siteUserDataDir();
  HWND targetHwnd = hwnd;
  auto handler = makeHandler2<ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler,
                              HRESULT, ICoreWebView2Environment *>(
      [targetHwnd](HRESULT hr, ICoreWebView2Environment *env) -> HRESULT {
        WindowSites *ws = nullptr;
        {
          std::lock_guard<std::mutex> lock(g_mu);
          auto it = g_windows.find(targetHwnd);
          if (it != g_windows.end()) ws = it->second;
        }
        if (!ws) return S_OK;
        if (FAILED(hr) || !env ||
            FAILED(env->QueryInterface(__uuidof(ICoreWebView2Environment3), ws->env3.put_void()))) {
          ws->envRequested = false;
          auto failed = std::move(ws->pendingCreate);
          ws->pendingCreate.clear();
          for (auto &site : failed) {
            site->creating = false;
            if (!site->closed) ws->emitSimple("failed", site->id);
          }
          return S_OK;
        }
        auto queued = std::move(ws->pendingCreate);
        ws->pendingCreate.clear();
        for (auto &site : queued) {
          site->creating = false;
          if (!site->closed) ws->createSiteController(site);
        }
        return S_OK;
      });
  if (FAILED(createEnv(nullptr, userData.c_str(), nullptr, handler.get()))) {
    envRequested = false;
    auto failed = std::move(pendingCreate);
    pendingCreate.clear();
    for (auto &site : failed) {
      site->creating = false;
      if (!site->closed) emitSimple("failed", site->id);
    }
  }
}

void WindowSites::createSiteController(const std::shared_ptr<Site> &site) {
  if (site->closed || site->creating || site->webview) return;
  site->creating = true;
  if (!env3) {
    pendingCreate.push_back(site);
    ensureEnv();
    return;
  }
  std::weak_ptr<Site> weakSite = site;
  auto handler = makeHandler2<ICoreWebView2CreateCoreWebView2CompositionControllerCompletedHandler,
                              HRESULT, ICoreWebView2CompositionController *>(
      [weakSite](HRESULT hr, ICoreWebView2CompositionController *comp) -> HRESULT {
        auto s = weakSite.lock();
        if (!s || s->closed || !s->owner) {
          if (comp) {
            ComPtr<ICoreWebView2Controller> c;
            if (SUCCEEDED(comp->QueryInterface(__uuidof(ICoreWebView2Controller), c.put_void())))
              c->Close();
          }
          return S_OK;
        }
        s->creating = false;
        if (FAILED(hr) || !comp) {
          s->owner->emitSimple("failed", s->id);
          return S_OK;
        }
        comp->AddRef();
        *s->compController.put() = comp;
        if (FAILED(comp->QueryInterface(__uuidof(ICoreWebView2Controller),
                                        s->controller.put_void())) ||
            FAILED(s->controller->get_CoreWebView2(s->webview.put()))) {
          s->owner->emitSimple("failed", s->id);
          return S_OK;
        }

        // White opaque page background by default (the site paints its own bg).
        ComPtr<ICoreWebView2Controller2> c2;
        if (SUCCEEDED(s->controller->QueryInterface(__uuidof(ICoreWebView2Controller2),
                                                    c2.put_void()))) {
          COREWEBVIEW2_COLOR bg{255, 255, 255, 255};
          c2->put_DefaultBackgroundColor(bg);
        }

        std::wstring host = urlHost(s->urlW);
        bool isPost = (host == L"platform.twitter.com");
        bool isVideo = (host == L"www.youtube.com");

        ComPtr<ICoreWebView2Settings> settings;
        if (SUCCEEDED(s->webview->get_Settings(settings.put())) && settings) {
          settings->put_AreDefaultScriptDialogsEnabled(FALSE);
          settings->put_AreDevToolsEnabled(FALSE);
          settings->put_IsStatusBarEnabled(FALSE);
          settings->put_IsZoomControlEnabled(FALSE);
          settings->put_IsWebMessageEnabled((isPost || isVideo) ? TRUE : FALSE);
        }

        // Bind composition visual (inner contentVisual) and settle size/zoom/scrollbars.
        s->compController->put_RootVisualTarget(s->contentVisual.get());
        s->ready = true;

        // Track cursor changes for interactive mode.
        EventRegistrationToken tok{};
        s->compController->add_CursorChanged(
            makeHandler2<ICoreWebView2CursorChangedEventHandler,
                         ICoreWebView2CompositionController *, IUnknown *>(
                [weakSite](ICoreWebView2CompositionController *cc, IUnknown *) -> HRESULT {
                  auto st = weakSite.lock();
                  if (!st || st->closed) return S_OK;
                  HCURSOR cur = nullptr;
                  if (SUCCEEDED(cc->get_Cursor(&cur))) st->cursor = cur;
                  return S_OK;
                })
                .get(),
            &tok);

        // Catch Escape and Ctrl+Shift+R while keyboard focus is inside the site WebView2.
        s->controller->add_AcceleratorKeyPressed(
            makeHandler2<ICoreWebView2AcceleratorKeyPressedEventHandler,
                         ICoreWebView2Controller *,
                         ICoreWebView2AcceleratorKeyPressedEventArgs *>(
                [weakSite](ICoreWebView2Controller *,
                           ICoreWebView2AcceleratorKeyPressedEventArgs *args) -> HRESULT {
                  auto st = weakSite.lock();
                  if (!st || st->closed || !st->owner) return S_OK;
                  if (st->owner->active.lock().get() != st.get()) return S_OK;
                  COREWEBVIEW2_KEY_EVENT_KIND kind = COREWEBVIEW2_KEY_EVENT_KIND_KEY_UP;
                  if (FAILED(args->get_KeyEventKind(&kind))) return S_OK;
                  if (kind != COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN &&
                      kind != COREWEBVIEW2_KEY_EVENT_KIND_SYSTEM_KEY_DOWN) {
                    return S_OK;
                  }
                  UINT vk = 0;
                  if (FAILED(args->get_VirtualKey(&vk))) return S_OK;
                  if (vk == VK_ESCAPE) {
                    args->put_Handled(TRUE);
                    st->owner->emitSimple("exit", st->id);
                  } else if (vk == 'R' && (GetKeyState(VK_CONTROL) < 0) &&
                             (GetKeyState(VK_SHIFT) < 0)) {
                    args->put_Handled(TRUE);
                    st->owner->emitSimple("reload", st->id);
                  }
                  return S_OK;
                })
                .get(),
            &tok);

        // Apply initial zoomed-out scrollbar state via CDP.
        s->applyScrollbarState(true);

        // Host-specific integration scripts (X post height, YouTube playing state).
        if (isPost) {
          s->webview->AddScriptToExecuteOnDocumentCreated(kPostScript, nullptr);
        } else if (isVideo) {
          s->webview->AddScriptToExecuteOnDocumentCreated(kVideoScript, nullptr);
        }

        if (isPost || isVideo) {
          s->webview->add_WebMessageReceived(
              makeHandler2<ICoreWebView2WebMessageReceivedEventHandler, ICoreWebView2 *,
                           ICoreWebView2WebMessageReceivedEventArgs *>(
                  [weakSite, isPost, isVideo](
                      ICoreWebView2 *,
                      ICoreWebView2WebMessageReceivedEventArgs *args) -> HRESULT {
                    auto st = weakSite.lock();
                    if (!st || st->closed || !st->owner) return S_OK;
                    LPWSTR raw = nullptr;
                    if (FAILED(args->TryGetWebMessageAsString(&raw)) || !raw) return S_OK;
                    std::string msgStr = toUtf8(raw);
                    CoTaskMemFree(raw);
                    if (msgStr.size() > kMaxWebMessageBytes) return S_OK;
                    JsonVal parsed;
                    if (!JsonParser(msgStr.c_str()).parse(parsed) || parsed.type != JsonVal::Obj)
                      return S_OK;
                    auto *t = parsed.get("type");
                    if (!t) return S_OK;
                    std::string type = t->asStr();
                    if (isPost && type == "height") {
                      auto *h = parsed.get("height");
                      if (h && h->type == JsonVal::Num && std::isfinite(h->num)) {
                        double clamped = std::clamp(h->num, 0.0, 50000.0);
                        char buf[64];
                        snprintf(buf, sizeof(buf), "%.2f", clamped);
                        st->owner->emitJson("{\"type\":\"height\",\"id\":" + jsonEscape(st->id) +
                                            ",\"height\":" + buf + "}");
                      }
                    } else if (isVideo && type == "playing") {
                      auto *p = parsed.get("playing");
                      if (p && p->type == JsonVal::Bool) {
                        st->owner->emitJson("{\"type\":\"playing\",\"id\":" + jsonEscape(st->id) +
                                            ",\"playing\":" + (p->b ? "true" : "false") + "}");
                      }
                    }
                    return S_OK;
                  })
                  .get(),
              &tok);
        }

        s->webview->add_NavigationStarting(
            makeHandler2<ICoreWebView2NavigationStartingEventHandler, ICoreWebView2 *,
                         ICoreWebView2NavigationStartingEventArgs *>(
                [weakSite](ICoreWebView2 *,
                           ICoreWebView2NavigationStartingEventArgs *args) -> HRESULT {
                  LPWSTR uri = nullptr;
                  if (SUCCEEDED(args->get_Uri(&uri)) && uri) {
                    std::wstring u(uri);
                    CoTaskMemFree(uri);
                    bool allowed = isWebUrl(u) || _wcsnicmp(u.c_str(), L"about:", 6) == 0;
                    if (!allowed) args->put_Cancel(TRUE);
                  }
                  return S_OK;
                })
                .get(),
            &tok);

        s->webview->add_NavigationCompleted(
            makeHandler2<ICoreWebView2NavigationCompletedEventHandler, ICoreWebView2 *,
                         ICoreWebView2NavigationCompletedEventArgs *>(
                [weakSite](ICoreWebView2 *wv,
                           ICoreWebView2NavigationCompletedEventArgs *args) -> HRESULT {
                  auto st = weakSite.lock();
                  if (!st || st->closed || !st->owner) return S_OK;
                  BOOL ok = FALSE;
                  args->get_IsSuccess(&ok);
                  if (!ok) {
                    COREWEBVIEW2_WEB_ERROR_STATUS status =
                        COREWEBVIEW2_WEB_ERROR_STATUS_UNKNOWN;
                    args->get_WebErrorStatus(&status);
                    if (status != COREWEBVIEW2_WEB_ERROR_STATUS_OPERATION_CANCELED) {
                      st->owner->emitSimple("failed", st->id);
                    }
                    return S_OK;
                  }
                  st->loaded = true;
                  st->applyScrollbarState(true);
                  if (st->playOnLoad) {
                    st->playOnLoad = false;
                    st->toggleVideo();
                  }
                  LPWSTR titleW = nullptr;
                  std::string title;
                  if (SUCCEEDED(wv->get_DocumentTitle(&titleW)) && titleW) {
                    title = toUtf8(titleW);
                    CoTaskMemFree(titleW);
                  }
                  st->owner->emitJson("{\"type\":\"loaded\",\"id\":" + jsonEscape(st->id) +
                                      ",\"title\":" + jsonEscape(title) + "}");
                  return S_OK;
                })
                .get(),
            &tok);

        s->webview->add_ProcessFailed(
            makeHandler2<ICoreWebView2ProcessFailedEventHandler, ICoreWebView2 *,
                         ICoreWebView2ProcessFailedEventArgs *>(
                [weakSite](ICoreWebView2 *, ICoreWebView2ProcessFailedEventArgs *) -> HRESULT {
                  auto st = weakSite.lock();
                  if (!st || st->closed || !st->owner) return S_OK;
                  st->loaded = false;
                  st->owner->emitSimple("failed", st->id);
                  return S_OK;
                })
                .get(),
            &tok);

        s->webview->add_NewWindowRequested(
            makeHandler2<ICoreWebView2NewWindowRequestedEventHandler, ICoreWebView2 *,
                         ICoreWebView2NewWindowRequestedEventArgs *>(
                [](ICoreWebView2 *, ICoreWebView2NewWindowRequestedEventArgs *args) -> HRESULT {
                  args->put_Handled(TRUE);
                  LPWSTR uri = nullptr;
                  if (SUCCEEDED(args->get_Uri(&uri)) && uri) {
                    std::wstring u(uri);
                    CoTaskMemFree(uri);
                    if (isWebUrl(u)) {
                      ShellExecuteW(nullptr, L"open", u.c_str(), nullptr, nullptr, SW_SHOWNORMAL);
                    }
                  }
                  return S_OK;
                })
                .get(),
            &tok);

        s->settle();
        s->reload();
        if (s->owner->active.lock().get() == s.get()) {
          s->owner->updateInputWindow();
          s->controller->MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
        }
        return S_OK;
      });

  if (FAILED(env3->CreateCoreWebView2CompositionController(hwnd, handler.get()))) {
    site->creating = false;
    emitSimple("failed", site->id);
  }
}

void WindowSites::sync(const JsonVal &msg) {
  std::vector<SiteSpec> wanted;
  if (auto *v = msg.get("views"); v && v->type == JsonVal::Arr) {
    wanted.reserve(v->arr.size());
    for (const auto &item : v->arr) {
      SiteSpec spec;
      if (auto *p = item.get("id")) spec.id = p->asStr();
      if (auto *p = item.get("url")) spec.url = p->asStr();
      if (auto *p = item.get("referrer")) spec.referrer = p->asStr();
      if (auto *p = item.get("x")) spec.rect.x = p->asNum();
      if (auto *p = item.get("y")) spec.rect.y = p->asNum();
      if (auto *p = item.get("width")) spec.rect.width = p->asNum();
      if (auto *p = item.get("height")) spec.rect.height = p->asNum();
      if (auto *p = item.get("scale")) spec.scale = p->asNum(1.0);
      if (auto *p = item.get("radius")) spec.radius = p->asNum(0.0);
      if (!spec.id.empty() && !spec.url.empty()) wanted.push_back(std::move(spec));
    }
  }

  bool sameSet = wanted.size() == lastOrder.size() && wanted.size() == views.size();
  for (size_t i = 0; sameSet && i < wanted.size(); ++i) {
    auto it = views.find(wanted[i].id);
    if (wanted[i].id != lastOrder[i] || it == views.end() ||
        it->second->address != wanted[i].url) {
      sameSet = false;
    }
  }

  if (!sameSet) {
    std::unordered_map<std::string, std::string> wantedUrls;
    for (const auto &spec : wanted) wantedUrls.emplace(spec.id, spec.url);
    auto act = active.lock();
    for (auto it = views.begin(); it != views.end();) {
      auto found = wantedUrls.find(it->first);
      if (found != wantedUrls.end() && found->second == it->second->address) {
        ++it;
        continue;
      }
      if (act && act.get() == it->second.get()) activate(nullptr);
      it->second->close();
      it = views.erase(it);
    }
  }

  if (!wanted.empty() && initDComp()) {
    if (auto *c = msg.get("clip"); c && c->type == JsonVal::Obj) {
      RectD clipD{c->get("x") ? c->get("x")->asNum() : 0, c->get("y") ? c->get("y")->asNum() : 0,
                  c->get("width") ? c->get("width")->asNum() : 0,
                  c->get("height") ? c->get("height")->asNum() : 0};
      clipPhys = toPhys(clipD);
      hasClip = true;
      rootClip->SetLeft(static_cast<float>(clipPhys.left));
      rootClip->SetTop(static_cast<float>(clipPhys.top));
      rootClip->SetRight(static_cast<float>(clipPhys.right));
      rootClip->SetBottom(static_cast<float>(clipPhys.bottom));
    }

    double d = dpiScale();
    std::vector<std::string> order;
    if (!sameSet) order.reserve(wanted.size());
    IDCompositionVisual *below = nullptr;

    for (const auto &spec : wanted) {
      std::shared_ptr<Site> site;
      auto it = views.find(spec.id);
      if (it != views.end()) {
        site = it->second;
      } else {
        std::wstring urlW = toWide(spec.url);
        if (!isWebUrl(urlW)) continue;
        site = std::make_shared<Site>();
        site->id = spec.id;
        site->address = spec.url;
        site->urlW = std::move(urlW);
        site->referrerW = toWide(spec.referrer);
        site->owner = this;
        site->timerId = kTimerBase + (nextTimerOffset++);
        if (FAILED(dcomp->CreateVisual(site->visual.put())) ||
            FAILED(dcomp->CreateVisual(site->contentVisual.put())) ||
            FAILED(dcomp->CreateRectangleClip(site->clip.put())) ||
            FAILED(dcomp->CreateScaleTransform(site->scaleTransform.put()))) {
          continue;
        }
        site->visual->SetClip(site->clip.get());
        site->visual->AddVisual(site->contentVisual.get(), FALSE, nullptr);
        rootVisual->AddVisual(site->visual.get(), TRUE, below);
        views.emplace(site->id, site);
        createSiteController(site);
      }

      if (!sameSet) {
        order.push_back(site->id);
        rootVisual->RemoveVisual(site->visual.get());
        rootVisual->AddVisual(site->visual.get(), TRUE, below);
      }
      below = site->visual.get();

      RECT frame = toPhys(spec.rect);
      RECT dummy{};
      bool hidden = hasClip && !IntersectRect(&dummy, &frame, &clipPhys);
      site->placeAt(frame, spec.scale, spec.radius * d, hidden);
    }
    if (!sameSet) lastOrder = std::move(order);
    dcomp->Commit();
  } else {
    lastOrder.clear();
    if (dcomp) dcomp->Commit();
  }

  coveredPhys.clear();
  if (auto *cov = msg.get("covered"); cov && cov->type == JsonVal::Arr) {
    coveredPhys.reserve(cov->arr.size());
    for (const auto &item : cov->arr) {
      RectD r{item.get("x") ? item.get("x")->asNum() : 0,
              item.get("y") ? item.get("y")->asNum() : 0,
              item.get("width") ? item.get("width")->asNum() : 0,
              item.get("height") ? item.get("height")->asNum() : 0};
      coveredPhys.push_back(toPhys(r));
    }
  }

  std::shared_ptr<Site> nextActive;
  if (auto *a = msg.get("active"); a && a->type == JsonVal::Str) {
    auto it = views.find(a->str);
    if (it != views.end()) nextActive = it->second;
  }
  activate(nextActive);
  updateInputWindow();
}

LRESULT CALLBACK inputWndProc(HWND h, UINT msg, WPARAM wParam, LPARAM lParam) {
  if (msg == WM_NCCREATE) {
    auto *cs = reinterpret_cast<CREATESTRUCTW *>(lParam);
    SetWindowLongPtrW(h, GWLP_USERDATA, reinterpret_cast<LONG_PTR>(cs->lpCreateParams));
    return TRUE;
  }
  auto *ws = reinterpret_cast<WindowSites *>(GetWindowLongPtrW(h, GWLP_USERDATA));
  if (!ws) return DefWindowProcW(h, msg, wParam, lParam);
  return ws->handleInputMsg(h, msg, wParam, lParam);
}

void WindowSites::ensureInputWindow() {
  if (inputHwnd) return;
  static std::once_flag regOnce;
  std::call_once(regOnce, [] {
    WNDCLASSW wc{};
    wc.style = CS_DBLCLKS;
    wc.lpfnWndProc = inputWndProc;
    wc.hInstance = GetModuleHandleW(nullptr);
    wc.hbrBackground = static_cast<HBRUSH>(GetStockObject(BLACK_BRUSH));
    wc.lpszClassName = L"GlassruneSiteInput";
    RegisterClassW(&wc);
  });
  // Owned nearly-invisible layered popup placed over the active site only while
  // interacting: never triggers WS_CLIPSIBLINGS on Electrobun's container (so
  // canvas strokes draw cleanly on top), alpha=1 stays hit-testable, and
  // SetWindowRgn punches out covered UI rects for the cross-process main WebView2.
  inputHwnd = CreateWindowExW(WS_EX_LAYERED | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE,
                              L"GlassruneSiteInput", L"", WS_POPUP, 0, 0, 0, 0, hwnd, nullptr,
                              GetModuleHandleW(nullptr), this);
  if (inputHwnd) {
    SetLayeredWindowAttributes(inputHwnd, 0, 1, LWA_ALPHA);
  }
}

HWND findMainRenderWidget(HWND root) {
  // Prefer the visible Chrome_RenderWidgetHostHWND inside Electrobun's container
  // (or any visible one) so we never target a site composition controller's hidden HWND.
  HWND container = FindWindowExW(root, nullptr, L"ContainerViewClass", nullptr);
  HWND searchRoot = container ? container : root;
  HWND found = nullptr;
  EnumChildWindows(
      searchRoot,
      [](HWND child, LPARAM lp) -> BOOL {
        wchar_t cls[64] = {};
        if (GetClassNameW(child, cls, 64) && wcscmp(cls, L"Chrome_RenderWidgetHostHWND") == 0) {
          RECT r{};
          if (IsWindowVisible(child) && GetClientRect(child, &r) && r.right > 0 && r.bottom > 0) {
            *reinterpret_cast<HWND *>(lp) = child;
            return FALSE;
          }
        }
        return TRUE;
      },
      reinterpret_cast<LPARAM>(&found));
  return found;
}

void WindowSites::updateInputWindow() {
  auto site = active.lock();
  if (!site || site->closed || !site->compController || !IsWindowVisible(hwnd) || IsIconic(hwnd)) {
    if (inputHwnd && IsWindow(inputHwnd)) {
      if (GetCapture() == inputHwnd) ReleaseCapture();
      ShowWindow(inputHwnd, SW_HIDE);
    }
    pressed = false;
    trackingMouse = false;
    return;
  }
  RECT visible = site->physFrame;
  if (hasClip && !IntersectRect(&visible, &site->physFrame, &clipPhys)) {
    visible = {0, 0, 0, 0};
  }
  int w = visible.right - visible.left;
  int h = visible.bottom - visible.top;
  if (w <= 0 || h <= 0) {
    if (inputHwnd && IsWindow(inputHwnd)) ShowWindow(inputHwnd, SW_HIDE);
    return;
  }
  ensureInputWindow();
  if (inputHwnd && IsWindow(inputHwnd)) {
    HRGN rgn = CreateRectRgn(0, 0, w, h);
    if (rgn) {
      for (const auto &cov : coveredPhys) {
        RECT sub{};
        if (IntersectRect(&sub, &cov, &visible)) {
          HRGN hole = CreateRectRgn(sub.left - visible.left, sub.top - visible.top,
                                    sub.right - visible.left, sub.bottom - visible.top);
          if (hole) {
            CombineRgn(rgn, rgn, hole, RGN_DIFF);
            DeleteObject(hole);
          }
        }
      }
      // SetWindowRgn takes ownership of rgn on success.
      if (!SetWindowRgn(inputHwnd, rgn, FALSE)) DeleteObject(rgn);
    }
    POINT origin{visible.left, visible.top};
    ClientToScreen(hwnd, &origin);
    // Owned popups stay above their owner automatically; avoid GW_HWNDPREV which
    // could be a topmost window like the taskbar and lift inputHwnd over other apps.
    bool topmost = (GetWindowLongPtrW(hwnd, GWL_EXSTYLE) & WS_EX_TOPMOST) != 0;
    UINT flags = SWP_NOACTIVATE | SWP_SHOWWINDOW | (topmost ? 0 : SWP_NOZORDER);
    SetWindowPos(inputHwnd, topmost ? HWND_TOPMOST : nullptr, origin.x, origin.y, w, h, flags);
  }
}

void WindowSites::activate(const std::shared_ptr<Site> &site) {
  auto prev = active.lock();
  if (prev.get() == site.get()) return;
  active = site;
  hasActive.store(site != nullptr, std::memory_order_relaxed);
  pressed = false;
  trackingMouse = false;
  if (site) {
    site->settle();
    updateInputWindow();
    if (site->controller) {
      site->controller->MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
    }
    return;
  }
  updateInputWindow();
  // Return keyboard focus to Electrobun's main webview so canvas shortcuts work immediately.
  if (HWND mainWv = findMainRenderWidget(hwnd)) {
    SetFocus(mainWv);
  } else {
    HWND child = GetWindow(hwnd, GW_CHILD);
    SetFocus(child ? child : hwnd);
  }
}

COREWEBVIEW2_MOUSE_EVENT_VIRTUAL_KEYS toVirtualKeys(WPARAM wParam) {
  DWORD k = COREWEBVIEW2_MOUSE_EVENT_VIRTUAL_KEYS_NONE;
  WORD mk = GET_KEYSTATE_WPARAM(wParam);
  if (mk & MK_LBUTTON) k |= COREWEBVIEW2_MOUSE_EVENT_VIRTUAL_KEYS_LEFT_BUTTON;
  if (mk & MK_RBUTTON) k |= COREWEBVIEW2_MOUSE_EVENT_VIRTUAL_KEYS_RIGHT_BUTTON;
  if (mk & MK_SHIFT) k |= COREWEBVIEW2_MOUSE_EVENT_VIRTUAL_KEYS_SHIFT;
  if (mk & MK_CONTROL) k |= COREWEBVIEW2_MOUSE_EVENT_VIRTUAL_KEYS_CONTROL;
  if (mk & MK_MBUTTON) k |= COREWEBVIEW2_MOUSE_EVENT_VIRTUAL_KEYS_MIDDLE_BUTTON;
  if (mk & MK_XBUTTON1) k |= COREWEBVIEW2_MOUSE_EVENT_VIRTUAL_KEYS_X_BUTTON1;
  if (mk & MK_XBUTTON2) k |= COREWEBVIEW2_MOUSE_EVENT_VIRTUAL_KEYS_X_BUTTON2;
  return static_cast<COREWEBVIEW2_MOUSE_EVENT_VIRTUAL_KEYS>(k);
}

POINT toSiteLocal(const Site &site, POINT clientPt) {
  LONG x = clientPt.x - site.physFrame.left;
  LONG y = clientPt.y - site.physFrame.top;
  LONG curW = site.physFrame.right - site.physFrame.left;
  LONG curH = site.physFrame.bottom - site.physFrame.top;
  if (curW > 0 && site.settledRenderW > 0 && site.settledRenderW != curW) {
    x = static_cast<LONG>(std::lround(x * static_cast<double>(site.settledRenderW) / curW));
  }
  if (curH > 0 && site.settledRenderH > 0 && site.settledRenderH != curH) {
    y = static_cast<LONG>(std::lround(y * static_cast<double>(site.settledRenderH) / curH));
  }
  return POINT{x, y};
}

LRESULT WindowSites::handleInputMsg(HWND h, UINT msg, WPARAM wParam, LPARAM lParam) {
  auto site = active.lock();
  if (!site || site->closed || !site->compController) {
    return DefWindowProcW(h, msg, wParam, lParam);
  }

  if (msg == WM_SETCURSOR) {
    if (LOWORD(lParam) == HTCLIENT) {
      SetCursor(site->cursor ? site->cursor : LoadCursorW(nullptr, IDC_ARROW));
      return TRUE;
    }
    return DefWindowProcW(h, msg, wParam, lParam);
  }

  if (msg == WM_CAPTURECHANGED) {
    pressed = false;
    return 0;
  }

  if (msg == WM_MOUSELEAVE) {
    trackingMouse = false;
    site->compController->SendMouseInput(COREWEBVIEW2_MOUSE_EVENT_KIND_LEAVE,
                                         COREWEBVIEW2_MOUSE_EVENT_VIRTUAL_KEYS_NONE, 0, POINT{0, 0});
    return 0;
  }

  if (msg == WM_MOUSEWHEEL || msg == WM_MOUSEHWHEEL) {
    // Ctrl+wheel zooms the canvas board rather than scrolling the site.
    if (GET_KEYSTATE_WPARAM(wParam) & MK_CONTROL) {
      if (HWND mainWv = findMainRenderWidget(hwnd)) {
        PostMessageW(mainWv, msg, wParam, lParam);
      }
      return 0;
    }
    POINT pt{GET_X_LPARAM(lParam), GET_Y_LPARAM(lParam)};
    ScreenToClient(hwnd, &pt);
    POINT local = toSiteLocal(*site, pt);
    auto kind = msg == WM_MOUSEWHEEL ? COREWEBVIEW2_MOUSE_EVENT_KIND_WHEEL
                                     : COREWEBVIEW2_MOUSE_EVENT_KIND_HORIZONTAL_WHEEL;
    site->compController->SendMouseInput(kind, toVirtualKeys(wParam),
                                         static_cast<UINT32>(GET_WHEEL_DELTA_WPARAM(wParam)), local);
    return 0;
  }

  POINT pt{GET_X_LPARAM(lParam), GET_Y_LPARAM(lParam)};
  ClientToScreen(h, &pt);
  ScreenToClient(hwnd, &pt);
  POINT local = toSiteLocal(*site, pt);
  auto keys = toVirtualKeys(wParam);
  UINT32 mouseData = 0;
  COREWEBVIEW2_MOUSE_EVENT_KIND kind{};
  bool forward = false;

  switch (msg) {
    case WM_MOUSEMOVE:
      if (!trackingMouse) {
        TRACKMOUSEEVENT tme{sizeof(tme), TME_LEAVE, h, 0};
        trackingMouse = TrackMouseEvent(&tme) != FALSE;
      }
      kind = COREWEBVIEW2_MOUSE_EVENT_KIND_MOVE;
      forward = true;
      break;
    case WM_LBUTTONDOWN:
      if (GetForegroundWindow() != hwnd) SetForegroundWindow(hwnd);
      SetCapture(h);
      pressed = true;
      if (site->controller) {
        site->controller->MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
      }
      kind = COREWEBVIEW2_MOUSE_EVENT_KIND_LEFT_BUTTON_DOWN;
      forward = true;
      break;
    case WM_LBUTTONUP:
      pressed = false;
      if (GetCapture() == h) ReleaseCapture();
      kind = COREWEBVIEW2_MOUSE_EVENT_KIND_LEFT_BUTTON_UP;
      forward = true;
      break;
    case WM_LBUTTONDBLCLK:
      kind = COREWEBVIEW2_MOUSE_EVENT_KIND_LEFT_BUTTON_DOUBLE_CLICK;
      forward = true;
      break;
    case WM_RBUTTONDOWN:
      if (GetForegroundWindow() != hwnd) SetForegroundWindow(hwnd);
      if (site->controller) {
        site->controller->MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
      }
      kind = COREWEBVIEW2_MOUSE_EVENT_KIND_RIGHT_BUTTON_DOWN;
      forward = true;
      break;
    case WM_RBUTTONUP:
      kind = COREWEBVIEW2_MOUSE_EVENT_KIND_RIGHT_BUTTON_UP;
      forward = true;
      break;
    case WM_RBUTTONDBLCLK:
      kind = COREWEBVIEW2_MOUSE_EVENT_KIND_RIGHT_BUTTON_DOUBLE_CLICK;
      forward = true;
      break;
    case WM_MBUTTONDOWN:
      kind = COREWEBVIEW2_MOUSE_EVENT_KIND_MIDDLE_BUTTON_DOWN;
      forward = true;
      break;
    case WM_MBUTTONUP:
      kind = COREWEBVIEW2_MOUSE_EVENT_KIND_MIDDLE_BUTTON_UP;
      forward = true;
      break;
    case WM_MBUTTONDBLCLK:
      kind = COREWEBVIEW2_MOUSE_EVENT_KIND_MIDDLE_BUTTON_DOUBLE_CLICK;
      forward = true;
      break;
    case WM_XBUTTONDOWN:
      kind = COREWEBVIEW2_MOUSE_EVENT_KIND_X_BUTTON_DOWN;
      mouseData = GET_XBUTTON_WPARAM(wParam);
      forward = true;
      break;
    case WM_XBUTTONUP:
      kind = COREWEBVIEW2_MOUSE_EVENT_KIND_X_BUTTON_UP;
      mouseData = GET_XBUTTON_WPARAM(wParam);
      forward = true;
      break;
    case WM_XBUTTONDBLCLK:
      kind = COREWEBVIEW2_MOUSE_EVENT_KIND_X_BUTTON_DOUBLE_CLICK;
      mouseData = GET_XBUTTON_WPARAM(wParam);
      forward = true;
      break;
    default:
      return DefWindowProcW(h, msg, wParam, lParam);
  }

  if (forward) {
    site->compController->SendMouseInput(kind, keys, mouseData, local);
    return 0;
  }
  return DefWindowProcW(h, msg, wParam, lParam);
}

bool WindowSites::handleTimer(UINT_PTR timerId) {
  for (auto &[_, site] : views) {
    if (site->timerId == timerId) {
      site->settle();
      return true;
    }
  }
  return false;
}

void WindowSites::notifyPositionChanged() {
  for (auto &[_, site] : views) {
    if (!site->closed && site->controller) {
      site->controller->NotifyParentWindowPositionChanged();
    }
  }
  updateInputWindow();
}

void WindowSites::drainTasks() {
  std::deque<std::function<void()>> batch;
  {
    std::lock_guard<std::mutex> lock(taskMu);
    batch.swap(pendingTasks);
  }
  for (auto &fn : batch) {
    if (fn) fn();
  }
}

void WindowSites::destroy() {
  {
    std::lock_guard<std::mutex> lock(taskMu);
    pendingTasks.clear();
  }
  activate(nullptr);
  lastSyncJson.clear();
  if (inputHwnd) {
    if (IsWindow(inputHwnd)) DestroyWindow(inputHwnd);
    inputHwnd = nullptr;
  }
  pendingCreate.clear();
  for (auto &[_, site] : views) site->close();
  views.clear();
  lastOrder.clear();
  rootClip.reset();
  rootVisual.reset();
  if (target) target->SetRoot(nullptr);
  target.reset();
  if (dcomp) dcomp->Commit();
  dcomp.reset();
  env3.reset();
  envRequested = false;
}

LRESULT CALLBACK windowSubclassProc(HWND hwnd, UINT msg, WPARAM wParam, LPARAM lParam) {
  WindowSites *ws = nullptr;
  WNDPROC orig = nullptr;
  {
    std::lock_guard<std::mutex> lock(g_mu);
    auto it = g_windows.find(hwnd);
    if (it != g_windows.end()) {
      ws = it->second;
      orig = ws->origProc;
    }
  }
  if (!ws || !orig) return DefWindowProcW(hwnd, msg, wParam, lParam);

  if (msg == WM_GLASSRUNE_TASK) {
    if (lParam) {
      auto *syncTask = reinterpret_cast<std::function<void()> *>(lParam);
      (*syncTask)();
    } else {
      ws->drainTasks();
    }
    return 0;
  }
  if (msg == WM_TIMER && wParam >= kTimerBase && ws->handleTimer(wParam)) {
    return 0;
  }
  if (msg == WM_WINDOWPOSCHANGED) {
    LRESULT res = CallWindowProcW(orig, hwnd, msg, wParam, lParam);
    ws->notifyPositionChanged();
    return res;
  }
  if (msg == WM_SHOWWINDOW) {
    LRESULT res = CallWindowProcW(orig, hwnd, msg, wParam, lParam);
    ws->updateInputWindow();
    return res;
  }
  if (msg == WM_DPICHANGED) {
    LRESULT res = CallWindowProcW(orig, hwnd, msg, wParam, lParam);
    if (!ws->lastSyncJson.empty()) {
      JsonVal replay;
      if (JsonParser(ws->lastSyncJson.c_str()).parse(replay) && replay.type == JsonVal::Obj) {
        ws->sync(replay);
      }
    }
    ws->notifyPositionChanged();
    return res;
  }
  if (msg == WM_NCDESTROY) {
    SetWindowLongPtrW(hwnd, GWLP_WNDPROC, reinterpret_cast<LONG_PTR>(orig));
    {
      std::lock_guard<std::mutex> lock(g_mu);
      g_windows.erase(hwnd);
    }
    ws->destroy();
    delete ws;
    return CallWindowProcW(orig, hwnd, msg, wParam, lParam);
  }
  return CallWindowProcW(orig, hwnd, msg, wParam, lParam);
}

bool postToWindow(HWND hwnd, std::function<void()> fn) {
  if (!hwnd || !IsWindow(hwnd)) return false;
  bool shouldPost = false;
  {
    std::lock_guard<std::mutex> lock(g_mu);
    auto it = g_windows.find(hwnd);
    if (it == g_windows.end()) return false;
    std::lock_guard<std::mutex> tlock(it->second->taskMu);
    shouldPost = it->second->pendingTasks.empty();
    it->second->pendingTasks.push_back(std::move(fn));
  }
  if (shouldPost && !PostMessageW(hwnd, WM_GLASSRUNE_TASK, 0, 0)) {
    std::lock_guard<std::mutex> lock(g_mu);
    auto it = g_windows.find(hwnd);
    if (it != g_windows.end()) {
      std::lock_guard<std::mutex> tlock(it->second->taskMu);
      it->second->pendingTasks.clear();
    }
    return false;
  }
  return true;
}

}  // namespace

extern "C" {

__declspec(dllexport) void glassrune_free(void *ptr) { free(ptr); }

__declspec(dllexport) bool glassrune_site_views_available() {
  return loadWebView2Creator() != nullptr;
}

__declspec(dllexport) bool glassrune_site_views_has_active(void *hwndPtr) {
  HWND hwnd = static_cast<HWND>(hwndPtr);
  if (!hwnd) return false;
  std::lock_guard<std::mutex> lock(g_mu);
  auto it = g_windows.find(hwnd);
  return it != g_windows.end() && it->second->hasActive.load(std::memory_order_relaxed);
}

__declspec(dllexport) bool glassrune_install_site_views(void *hwndPtr, EventCallback onEvent,
                                                        SnapshotCallback onSnapshot) {
  HWND hwnd = static_cast<HWND>(hwndPtr);
  if (!hwnd || !IsWindow(hwnd) || !loadWebView2Creator()) return false;

  WindowSites *ws = nullptr;
  {
    std::lock_guard<std::mutex> lock(g_mu);
    auto it = g_windows.find(hwnd);
    if (it != g_windows.end()) {
      it->second->onEvent = onEvent;
      it->second->onSnapshot = onSnapshot;
      return true;
    }
    ws = new WindowSites();
    ws->hwnd = hwnd;
    ws->onEvent = onEvent;
    ws->onSnapshot = onSnapshot;
    WNDPROC prev = reinterpret_cast<WNDPROC>(
        SetWindowLongPtrW(hwnd, GWLP_WNDPROC, reinterpret_cast<LONG_PTR>(windowSubclassProc)));
    if (!prev) {
      delete ws;
      return false;
    }
    ws->origProc = prev;
    g_windows.emplace(hwnd, ws);
  }

  bool ok = false;
  std::function<void()> initTask = [ws, &ok] {
    ok = ws->initDComp();
    if (ok) ws->ensureEnv();
  };
  // Synchronous SendMessage ensures DComp is ready before returning to Bun.
  SendMessageW(hwnd, WM_GLASSRUNE_TASK, 0, reinterpret_cast<LPARAM>(&initTask));
  if (!ok) {
    WNDPROC orig = nullptr;
    {
      std::lock_guard<std::mutex> lock(g_mu);
      auto it = g_windows.find(hwnd);
      if (it != g_windows.end() && it->second == ws) {
        orig = ws->origProc;
        g_windows.erase(it);
      } else {
        ws = nullptr;
      }
    }
    if (ws) {
      if (orig && IsWindow(hwnd)) {
        SetWindowLongPtrW(hwnd, GWLP_WNDPROC, reinterpret_cast<LONG_PTR>(orig));
      }
      ws->destroy();
      delete ws;
    }
  }
  return ok;
}

__declspec(dllexport) void glassrune_site_views_sync(void *hwndPtr, const char *jsonUtf8) {
  HWND hwnd = static_cast<HWND>(hwndPtr);
  if (!hwnd || !jsonUtf8) return;
  std::string copy(jsonUtf8);
  postToWindow(hwnd, [hwnd, payload = std::move(copy)] {
    WindowSites *ws = nullptr;
    {
      std::lock_guard<std::mutex> lock(g_mu);
      auto it = g_windows.find(hwnd);
      if (it != g_windows.end()) ws = it->second;
    }
    if (!ws) return;
    JsonVal msg;
    if (JsonParser(payload.c_str()).parse(msg) && msg.type == JsonVal::Obj) {
      ws->lastSyncJson = std::move(payload);
      ws->sync(msg);
    }
  });
}

__declspec(dllexport) void glassrune_site_views_reload(void *hwndPtr, const char *idUtf8) {
  HWND hwnd = static_cast<HWND>(hwndPtr);
  if (!hwnd || !idUtf8) return;
  std::string id(idUtf8);
  postToWindow(hwnd, [hwnd, id = std::move(id)] {
    WindowSites *ws = nullptr;
    {
      std::lock_guard<std::mutex> lock(g_mu);
      auto it = g_windows.find(hwnd);
      if (it != g_windows.end()) ws = it->second;
    }
    if (!ws) return;
    auto it = ws->views.find(id);
    if (it != ws->views.end()) it->second->reload();
  });
}

__declspec(dllexport) void glassrune_site_views_toggle_video(void *hwndPtr, const char *idUtf8) {
  HWND hwnd = static_cast<HWND>(hwndPtr);
  if (!hwnd || !idUtf8) return;
  std::string id(idUtf8);
  postToWindow(hwnd, [hwnd, id = std::move(id)] {
    WindowSites *ws = nullptr;
    {
      std::lock_guard<std::mutex> lock(g_mu);
      auto it = g_windows.find(hwnd);
      if (it != g_windows.end()) ws = it->second;
    }
    if (!ws) return;
    auto it = ws->views.find(id);
    if (it != ws->views.end()) it->second->toggleVideo();
  });
}

__declspec(dllexport) void glassrune_site_views_snapshot(void *hwndPtr, const char *idUtf8,
                                                         int width, uint32_t requestId) {
  HWND hwnd = static_cast<HWND>(hwndPtr);
  SnapshotCallback fallbackCb = nullptr;
  {
    std::lock_guard<std::mutex> lock(g_mu);
    auto it = g_windows.find(hwnd);
    if (it != g_windows.end()) fallbackCb = it->second->onSnapshot;
  }
  if (!hwnd || !idUtf8) {
    if (fallbackCb) fallbackCb(requestId, nullptr);
    return;
  }
  std::string id(idUtf8);
  bool posted = postToWindow(hwnd, [hwnd, id = std::move(id), width, requestId, fallbackCb] {
    WindowSites *ws = nullptr;
    {
      std::lock_guard<std::mutex> lock(g_mu);
      auto it = g_windows.find(hwnd);
      if (it != g_windows.end()) ws = it->second;
    }
    SnapshotCallback cb = ws ? ws->onSnapshot : fallbackCb;
    if (!ws || !cb) {
      if (cb) cb(requestId, nullptr);
      return;
    }
    auto it = ws->views.find(id);
    if (it == ws->views.end()) {
      cb(requestId, nullptr);
      return;
    }
    it->second->snapshot(width, requestId, cb);
  });
  if (!posted && fallbackCb) fallbackCb(requestId, nullptr);
}

__declspec(dllexport) void glassrune_site_views_close(void *hwndPtr) {
  HWND hwnd = static_cast<HWND>(hwndPtr);
  if (!hwnd) return;
  postToWindow(hwnd, [hwnd] {
    WindowSites *ws = nullptr;
    {
      std::lock_guard<std::mutex> lock(g_mu);
      auto it = g_windows.find(hwnd);
      if (it != g_windows.end()) ws = it->second;
    }
    if (ws) ws->destroy();
  });
}

}  // extern "C"
