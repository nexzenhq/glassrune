// Minimal subset of Microsoft WebView2.h (SDK 1.0.2903.40) COM interfaces used by site_views.cpp.
// Keeps Windows builds self-contained with zero NuGet download during pre-build.
#pragma once
#include <windows.h>
#include <unknwn.h>
#include <objidl.h>
#include <eventtoken.h>

struct COREWEBVIEW2_COLOR { BYTE A; BYTE R; BYTE G; BYTE B; };

enum COREWEBVIEW2_KEY_EVENT_KIND {
        COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN	= 0,
        COREWEBVIEW2_KEY_EVENT_KIND_KEY_UP	= ( COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN + 1 ) ,
        COREWEBVIEW2_KEY_EVENT_KIND_SYSTEM_KEY_DOWN	= ( COREWEBVIEW2_KEY_EVENT_KIND_KEY_UP + 1 ) ,
        COREWEBVIEW2_KEY_EVENT_KIND_SYSTEM_KEY_UP	= ( COREWEBVIEW2_KEY_EVENT_KIND_SYSTEM_KEY_DOWN + 1 )
    };

struct COREWEBVIEW2_PHYSICAL_KEY_STATUS {
        UINT32 RepeatCount;
        UINT32 ScanCode;
        BOOL IsExtendedKey;
        BOOL IsMenuKeyDown;
        BOOL WasKeyDown;
        BOOL IsKeyReleased;
    };

enum COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT {
        COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_PNG	= 0,
        COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_JPEG	= ( COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_PNG + 1 )
    };

enum COREWEBVIEW2_MOUSE_EVENT_KIND {
        COREWEBVIEW2_MOUSE_EVENT_KIND_HORIZONTAL_WHEEL	= 526,
        COREWEBVIEW2_MOUSE_EVENT_KIND_LEFT_BUTTON_DOUBLE_CLICK	= 515,
        COREWEBVIEW2_MOUSE_EVENT_KIND_LEFT_BUTTON_DOWN	= 513,
        COREWEBVIEW2_MOUSE_EVENT_KIND_LEFT_BUTTON_UP	= 514,
        COREWEBVIEW2_MOUSE_EVENT_KIND_LEAVE	= 675,
        COREWEBVIEW2_MOUSE_EVENT_KIND_MIDDLE_BUTTON_DOUBLE_CLICK	= 521,
        COREWEBVIEW2_MOUSE_EVENT_KIND_MIDDLE_BUTTON_DOWN	= 519,
        COREWEBVIEW2_MOUSE_EVENT_KIND_MIDDLE_BUTTON_UP	= 520,
        COREWEBVIEW2_MOUSE_EVENT_KIND_MOVE	= 512,
        COREWEBVIEW2_MOUSE_EVENT_KIND_RIGHT_BUTTON_DOUBLE_CLICK	= 518,
        COREWEBVIEW2_MOUSE_EVENT_KIND_RIGHT_BUTTON_DOWN	= 516,
        COREWEBVIEW2_MOUSE_EVENT_KIND_RIGHT_BUTTON_UP	= 517,
        COREWEBVIEW2_MOUSE_EVENT_KIND_WHEEL	= 522,
        COREWEBVIEW2_MOUSE_EVENT_KIND_X_BUTTON_DOUBLE_CLICK	= 525,
        COREWEBVIEW2_MOUSE_EVENT_KIND_X_BUTTON_DOWN	= 523,
        COREWEBVIEW2_MOUSE_EVENT_KIND_X_BUTTON_UP	= 524,
        COREWEBVIEW2_MOUSE_EVENT_KIND_NON_CLIENT_RIGHT_BUTTON_DOWN	= 164,
        COREWEBVIEW2_MOUSE_EVENT_KIND_NON_CLIENT_RIGHT_BUTTON_UP	= 165
    };

enum COREWEBVIEW2_MOUSE_EVENT_VIRTUAL_KEYS {
        COREWEBVIEW2_MOUSE_EVENT_VIRTUAL_KEYS_NONE	= 0,
        COREWEBVIEW2_MOUSE_EVENT_VIRTUAL_KEYS_LEFT_BUTTON	= 0x1,
        COREWEBVIEW2_MOUSE_EVENT_VIRTUAL_KEYS_RIGHT_BUTTON	= 0x2,
        COREWEBVIEW2_MOUSE_EVENT_VIRTUAL_KEYS_SHIFT	= 0x4,
        COREWEBVIEW2_MOUSE_EVENT_VIRTUAL_KEYS_CONTROL	= 0x8,
        COREWEBVIEW2_MOUSE_EVENT_VIRTUAL_KEYS_MIDDLE_BUTTON	= 0x10,
        COREWEBVIEW2_MOUSE_EVENT_VIRTUAL_KEYS_X_BUTTON1	= 0x20,
        COREWEBVIEW2_MOUSE_EVENT_VIRTUAL_KEYS_X_BUTTON2	= 0x40
    };

enum COREWEBVIEW2_MOVE_FOCUS_REASON {
        COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC	= 0,
        COREWEBVIEW2_MOVE_FOCUS_REASON_NEXT	= ( COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC + 1 ) ,
        COREWEBVIEW2_MOVE_FOCUS_REASON_PREVIOUS	= ( COREWEBVIEW2_MOVE_FOCUS_REASON_NEXT + 1 )
    };

enum COREWEBVIEW2_POINTER_EVENT_KIND {
        COREWEBVIEW2_POINTER_EVENT_KIND_ACTIVATE	= 587,
        COREWEBVIEW2_POINTER_EVENT_KIND_DOWN	= 582,
        COREWEBVIEW2_POINTER_EVENT_KIND_ENTER	= 585,
        COREWEBVIEW2_POINTER_EVENT_KIND_LEAVE	= 586,
        COREWEBVIEW2_POINTER_EVENT_KIND_UP	= 583,
        COREWEBVIEW2_POINTER_EVENT_KIND_UPDATE	= 581
    };

enum COREWEBVIEW2_WEB_ERROR_STATUS {
        COREWEBVIEW2_WEB_ERROR_STATUS_UNKNOWN	= 0,
        COREWEBVIEW2_WEB_ERROR_STATUS_CERTIFICATE_COMMON_NAME_IS_INCORRECT	= ( COREWEBVIEW2_WEB_ERROR_STATUS_UNKNOWN + 1 ) ,
        COREWEBVIEW2_WEB_ERROR_STATUS_CERTIFICATE_EXPIRED	= ( COREWEBVIEW2_WEB_ERROR_STATUS_CERTIFICATE_COMMON_NAME_IS_INCORRECT + 1 ) ,
        COREWEBVIEW2_WEB_ERROR_STATUS_CLIENT_CERTIFICATE_CONTAINS_ERRORS	= ( COREWEBVIEW2_WEB_ERROR_STATUS_CERTIFICATE_EXPIRED + 1 ) ,
        COREWEBVIEW2_WEB_ERROR_STATUS_CERTIFICATE_REVOKED	= ( COREWEBVIEW2_WEB_ERROR_STATUS_CLIENT_CERTIFICATE_CONTAINS_ERRORS + 1 ) ,
        COREWEBVIEW2_WEB_ERROR_STATUS_CERTIFICATE_IS_INVALID	= ( COREWEBVIEW2_WEB_ERROR_STATUS_CERTIFICATE_REVOKED + 1 ) ,
        COREWEBVIEW2_WEB_ERROR_STATUS_SERVER_UNREACHABLE	= ( COREWEBVIEW2_WEB_ERROR_STATUS_CERTIFICATE_IS_INVALID + 1 ) ,
        COREWEBVIEW2_WEB_ERROR_STATUS_TIMEOUT	= ( COREWEBVIEW2_WEB_ERROR_STATUS_SERVER_UNREACHABLE + 1 ) ,
        COREWEBVIEW2_WEB_ERROR_STATUS_ERROR_HTTP_INVALID_SERVER_RESPONSE	= ( COREWEBVIEW2_WEB_ERROR_STATUS_TIMEOUT + 1 ) ,
        COREWEBVIEW2_WEB_ERROR_STATUS_CONNECTION_ABORTED	= ( COREWEBVIEW2_WEB_ERROR_STATUS_ERROR_HTTP_INVALID_SERVER_RESPONSE + 1 ) ,
        COREWEBVIEW2_WEB_ERROR_STATUS_CONNECTION_RESET	= ( COREWEBVIEW2_WEB_ERROR_STATUS_CONNECTION_ABORTED + 1 ) ,
        COREWEBVIEW2_WEB_ERROR_STATUS_DISCONNECTED	= ( COREWEBVIEW2_WEB_ERROR_STATUS_CONNECTION_RESET + 1 ) ,
        COREWEBVIEW2_WEB_ERROR_STATUS_CANNOT_CONNECT	= ( COREWEBVIEW2_WEB_ERROR_STATUS_DISCONNECTED + 1 ) ,
        COREWEBVIEW2_WEB_ERROR_STATUS_HOST_NAME_NOT_RESOLVED	= ( COREWEBVIEW2_WEB_ERROR_STATUS_CANNOT_CONNECT + 1 ) ,
        COREWEBVIEW2_WEB_ERROR_STATUS_OPERATION_CANCELED	= ( COREWEBVIEW2_WEB_ERROR_STATUS_HOST_NAME_NOT_RESOLVED + 1 ) ,
        COREWEBVIEW2_WEB_ERROR_STATUS_REDIRECT_FAILED	= ( COREWEBVIEW2_WEB_ERROR_STATUS_OPERATION_CANCELED + 1 ) ,
        COREWEBVIEW2_WEB_ERROR_STATUS_UNEXPECTED_ERROR	= ( COREWEBVIEW2_WEB_ERROR_STATUS_REDIRECT_FAILED + 1 ) ,
        COREWEBVIEW2_WEB_ERROR_STATUS_VALID_AUTHENTICATION_CREDENTIALS_REQUIRED	= ( COREWEBVIEW2_WEB_ERROR_STATUS_UNEXPECTED_ERROR + 1 ) ,
        COREWEBVIEW2_WEB_ERROR_STATUS_VALID_PROXY_AUTHENTICATION_REQUIRED	= ( COREWEBVIEW2_WEB_ERROR_STATUS_VALID_AUTHENTICATION_CREDENTIALS_REQUIRED + 1 )
    };

enum COREWEBVIEW2_WEB_RESOURCE_CONTEXT {
        COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL	= 0,
        COREWEBVIEW2_WEB_RESOURCE_CONTEXT_DOCUMENT	= ( COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL + 1 ) ,
        COREWEBVIEW2_WEB_RESOURCE_CONTEXT_STYLESHEET	= ( COREWEBVIEW2_WEB_RESOURCE_CONTEXT_DOCUMENT + 1 ) ,
        COREWEBVIEW2_WEB_RESOURCE_CONTEXT_IMAGE	= ( COREWEBVIEW2_WEB_RESOURCE_CONTEXT_STYLESHEET + 1 ) ,
        COREWEBVIEW2_WEB_RESOURCE_CONTEXT_MEDIA	= ( COREWEBVIEW2_WEB_RESOURCE_CONTEXT_IMAGE + 1 ) ,
        COREWEBVIEW2_WEB_RESOURCE_CONTEXT_FONT	= ( COREWEBVIEW2_WEB_RESOURCE_CONTEXT_MEDIA + 1 ) ,
        COREWEBVIEW2_WEB_RESOURCE_CONTEXT_SCRIPT	= ( COREWEBVIEW2_WEB_RESOURCE_CONTEXT_FONT + 1 ) ,
        COREWEBVIEW2_WEB_RESOURCE_CONTEXT_XML_HTTP_REQUEST	= ( COREWEBVIEW2_WEB_RESOURCE_CONTEXT_SCRIPT + 1 ) ,
        COREWEBVIEW2_WEB_RESOURCE_CONTEXT_FETCH	= ( COREWEBVIEW2_WEB_RESOURCE_CONTEXT_XML_HTTP_REQUEST + 1 ) ,
        COREWEBVIEW2_WEB_RESOURCE_CONTEXT_TEXT_TRACK	= ( COREWEBVIEW2_WEB_RESOURCE_CONTEXT_FETCH + 1 ) ,
        COREWEBVIEW2_WEB_RESOURCE_CONTEXT_EVENT_SOURCE	= ( COREWEBVIEW2_WEB_RESOURCE_CONTEXT_TEXT_TRACK + 1 ) ,
        COREWEBVIEW2_WEB_RESOURCE_CONTEXT_WEBSOCKET	= ( COREWEBVIEW2_WEB_RESOURCE_CONTEXT_EVENT_SOURCE + 1 ) ,
        COREWEBVIEW2_WEB_RESOURCE_CONTEXT_MANIFEST	= ( COREWEBVIEW2_WEB_RESOURCE_CONTEXT_WEBSOCKET + 1 ) ,
        COREWEBVIEW2_WEB_RESOURCE_CONTEXT_SIGNED_EXCHANGE	= ( COREWEBVIEW2_WEB_RESOURCE_CONTEXT_MANIFEST + 1 ) ,
        COREWEBVIEW2_WEB_RESOURCE_CONTEXT_PING	= ( COREWEBVIEW2_WEB_RESOURCE_CONTEXT_SIGNED_EXCHANGE + 1 ) ,
        COREWEBVIEW2_WEB_RESOURCE_CONTEXT_CSP_VIOLATION_REPORT	= ( COREWEBVIEW2_WEB_RESOURCE_CONTEXT_PING + 1 ) ,
        COREWEBVIEW2_WEB_RESOURCE_CONTEXT_OTHER	= ( COREWEBVIEW2_WEB_RESOURCE_CONTEXT_CSP_VIOLATION_REPORT + 1 )
    };

interface ICoreWebView2;
interface ICoreWebView2AcceleratorKeyPressedEventArgs;
interface ICoreWebView2AcceleratorKeyPressedEventHandler;
interface ICoreWebView2AddScriptToExecuteOnDocumentCreatedCompletedHandler;
interface ICoreWebView2CallDevToolsProtocolMethodCompletedHandler;
interface ICoreWebView2CapturePreviewCompletedHandler;
interface ICoreWebView2CompositionController;
interface ICoreWebView2ContainsFullScreenElementChangedEventHandler;
interface ICoreWebView2ContentLoadingEventHandler;
interface ICoreWebView2Controller;
interface ICoreWebView2Controller2;
interface ICoreWebView2CookieManager;
interface ICoreWebView2CreateCoreWebView2CompositionControllerCompletedHandler;
interface ICoreWebView2CreateCoreWebView2ControllerCompletedHandler;
interface ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler;
interface ICoreWebView2CursorChangedEventHandler;
interface ICoreWebView2DOMContentLoadedEventHandler;
interface ICoreWebView2Deferral;
interface ICoreWebView2DevToolsProtocolEventReceiver;
interface ICoreWebView2DocumentTitleChangedEventHandler;
interface ICoreWebView2Environment;
interface ICoreWebView2Environment2;
interface ICoreWebView2Environment3;
interface ICoreWebView2EnvironmentOptions;
interface ICoreWebView2ExecuteScriptCompletedHandler;
interface ICoreWebView2FocusChangedEventHandler;
interface ICoreWebView2HistoryChangedEventHandler;
interface ICoreWebView2HttpRequestHeaders;
interface ICoreWebView2MoveFocusRequestedEventHandler;
interface ICoreWebView2NavigationCompletedEventArgs;
interface ICoreWebView2NavigationCompletedEventHandler;
interface ICoreWebView2NavigationStartingEventArgs;
interface ICoreWebView2NavigationStartingEventHandler;
interface ICoreWebView2NewBrowserVersionAvailableEventHandler;
interface ICoreWebView2NewWindowRequestedEventArgs;
interface ICoreWebView2NewWindowRequestedEventHandler;
interface ICoreWebView2PermissionRequestedEventHandler;
interface ICoreWebView2PointerInfo;
interface ICoreWebView2ProcessFailedEventArgs;
interface ICoreWebView2ProcessFailedEventHandler;
interface ICoreWebView2ScriptDialogOpeningEventHandler;
interface ICoreWebView2Settings;
interface ICoreWebView2SourceChangedEventHandler;
interface ICoreWebView2WebMessageReceivedEventArgs;
interface ICoreWebView2WebMessageReceivedEventHandler;
interface ICoreWebView2WebResourceRequest;
interface ICoreWebView2WebResourceRequestedEventHandler;
interface ICoreWebView2WebResourceResponse;
interface ICoreWebView2WebResourceResponseReceivedEventHandler;
interface ICoreWebView2WindowCloseRequestedEventHandler;
interface ICoreWebView2WindowFeatures;
interface ICoreWebView2ZoomFactorChangedEventHandler;
interface ICoreWebView2_2;

MIDL_INTERFACE("e562e4f0-d7fa-43ac-8d71-c05150499f00")
ICoreWebView2Settings : public IUnknown {
public:
  virtual  HRESULT STDMETHODCALLTYPE get_IsScriptEnabled(
  BOOL *isScriptEnabled) = 0;
  virtual  HRESULT STDMETHODCALLTYPE put_IsScriptEnabled(
  BOOL isScriptEnabled) = 0;
  virtual  HRESULT STDMETHODCALLTYPE get_IsWebMessageEnabled(
  BOOL *isWebMessageEnabled) = 0;
  virtual  HRESULT STDMETHODCALLTYPE put_IsWebMessageEnabled(
  BOOL isWebMessageEnabled) = 0;
  virtual  HRESULT STDMETHODCALLTYPE get_AreDefaultScriptDialogsEnabled(
  BOOL *areDefaultScriptDialogsEnabled) = 0;
  virtual  HRESULT STDMETHODCALLTYPE put_AreDefaultScriptDialogsEnabled(
  BOOL areDefaultScriptDialogsEnabled) = 0;
  virtual  HRESULT STDMETHODCALLTYPE get_IsStatusBarEnabled(
  BOOL *isStatusBarEnabled) = 0;
  virtual  HRESULT STDMETHODCALLTYPE put_IsStatusBarEnabled(
  BOOL isStatusBarEnabled) = 0;
  virtual  HRESULT STDMETHODCALLTYPE get_AreDevToolsEnabled(
  BOOL *areDevToolsEnabled) = 0;
  virtual  HRESULT STDMETHODCALLTYPE put_AreDevToolsEnabled(
  BOOL areDevToolsEnabled) = 0;
  virtual  HRESULT STDMETHODCALLTYPE get_AreDefaultContextMenusEnabled(
  BOOL *enabled) = 0;
  virtual  HRESULT STDMETHODCALLTYPE put_AreDefaultContextMenusEnabled(
  BOOL enabled) = 0;
  virtual  HRESULT STDMETHODCALLTYPE get_AreHostObjectsAllowed(
  BOOL *allowed) = 0;
  virtual  HRESULT STDMETHODCALLTYPE put_AreHostObjectsAllowed(
  BOOL allowed) = 0;
  virtual  HRESULT STDMETHODCALLTYPE get_IsZoomControlEnabled(
  BOOL *enabled) = 0;
  virtual  HRESULT STDMETHODCALLTYPE put_IsZoomControlEnabled(
  BOOL enabled) = 0;
  virtual  HRESULT STDMETHODCALLTYPE get_IsBuiltInErrorPageEnabled(
  BOOL *enabled) = 0;
  virtual  HRESULT STDMETHODCALLTYPE put_IsBuiltInErrorPageEnabled(
  BOOL enabled) = 0;
};

MIDL_INTERFACE("97055cd4-512c-4264-8b5f-e3f446cea6a5")
ICoreWebView2WebResourceRequest : public IUnknown {
public:
  virtual  HRESULT STDMETHODCALLTYPE get_Uri(
  LPWSTR *uri) = 0;
  virtual  HRESULT STDMETHODCALLTYPE put_Uri(
  LPCWSTR uri) = 0;
  virtual  HRESULT STDMETHODCALLTYPE get_Method(
  LPWSTR *method) = 0;
  virtual  HRESULT STDMETHODCALLTYPE put_Method(
  LPCWSTR method) = 0;
  virtual  HRESULT STDMETHODCALLTYPE get_Content(
  IStream **content) = 0;
  virtual  HRESULT STDMETHODCALLTYPE put_Content(
  IStream *content) = 0;
  virtual  HRESULT STDMETHODCALLTYPE get_Headers(
  ICoreWebView2HttpRequestHeaders **headers) = 0;
};

MIDL_INTERFACE("5b495469-e119-438a-9b18-7604f25f2e49")
ICoreWebView2NavigationStartingEventArgs : public IUnknown {
public:
  virtual  HRESULT STDMETHODCALLTYPE get_Uri(
  LPWSTR *uri) = 0;
  virtual  HRESULT STDMETHODCALLTYPE get_IsUserInitiated(
  BOOL *isUserInitiated) = 0;
  virtual  HRESULT STDMETHODCALLTYPE get_IsRedirected(
  BOOL *isRedirected) = 0;
  virtual  HRESULT STDMETHODCALLTYPE get_RequestHeaders(
  ICoreWebView2HttpRequestHeaders **requestHeaders) = 0;
  virtual  HRESULT STDMETHODCALLTYPE get_Cancel(
  BOOL *cancel) = 0;
  virtual  HRESULT STDMETHODCALLTYPE put_Cancel(
  BOOL cancel) = 0;
  virtual  HRESULT STDMETHODCALLTYPE get_NavigationId(
  UINT64 *navigationId) = 0;
};

MIDL_INTERFACE("30d68b7d-20d9-4752-a9ca-ec8448fbb5c1")
ICoreWebView2NavigationCompletedEventArgs : public IUnknown {
public:
  virtual  HRESULT STDMETHODCALLTYPE get_IsSuccess(
  BOOL *isSuccess) = 0;
  virtual  HRESULT STDMETHODCALLTYPE get_WebErrorStatus(
  COREWEBVIEW2_WEB_ERROR_STATUS *webErrorStatus) = 0;
  virtual  HRESULT STDMETHODCALLTYPE get_NavigationId(
  UINT64 *navigationId) = 0;
};

MIDL_INTERFACE("34acb11c-fc37-4418-9132-f9c21d1eafb9")
ICoreWebView2NewWindowRequestedEventArgs : public IUnknown {
public:
  virtual  HRESULT STDMETHODCALLTYPE get_Uri(
  LPWSTR *uri) = 0;
  virtual  HRESULT STDMETHODCALLTYPE put_NewWindow(
  ICoreWebView2 *newWindow) = 0;
  virtual  HRESULT STDMETHODCALLTYPE get_NewWindow(
  ICoreWebView2 **newWindow) = 0;
  virtual  HRESULT STDMETHODCALLTYPE put_Handled(
  BOOL handled) = 0;
  virtual  HRESULT STDMETHODCALLTYPE get_Handled(
  BOOL *handled) = 0;
  virtual  HRESULT STDMETHODCALLTYPE get_IsUserInitiated(
  BOOL *isUserInitiated) = 0;
  virtual HRESULT STDMETHODCALLTYPE GetDeferral(
  ICoreWebView2Deferral **deferral) = 0;
  virtual  HRESULT STDMETHODCALLTYPE get_WindowFeatures(
  ICoreWebView2WindowFeatures **value) = 0;
};

MIDL_INTERFACE("0f99a40c-e962-4207-9e92-e3d542eff849")
ICoreWebView2WebMessageReceivedEventArgs : public IUnknown {
public:
  virtual  HRESULT STDMETHODCALLTYPE get_Source(
  LPWSTR *value) = 0;
  virtual  HRESULT STDMETHODCALLTYPE get_WebMessageAsJson(
  LPWSTR *value) = 0;
  virtual HRESULT STDMETHODCALLTYPE TryGetWebMessageAsString(
  LPWSTR *value) = 0;
};

MIDL_INTERFACE("9f760f8a-fb79-42be-9990-7b56900fa9c7")
ICoreWebView2AcceleratorKeyPressedEventArgs : public IUnknown {
public:
  virtual  HRESULT STDMETHODCALLTYPE get_KeyEventKind(
  COREWEBVIEW2_KEY_EVENT_KIND *keyEventKind) = 0;
  virtual  HRESULT STDMETHODCALLTYPE get_VirtualKey(
  UINT *virtualKey) = 0;
  virtual  HRESULT STDMETHODCALLTYPE get_KeyEventLParam(
  INT *lParam) = 0;
  virtual  HRESULT STDMETHODCALLTYPE get_PhysicalKeyStatus(
  COREWEBVIEW2_PHYSICAL_KEY_STATUS *physicalKeyStatus) = 0;
  virtual  HRESULT STDMETHODCALLTYPE get_Handled(
  BOOL *handled) = 0;
  virtual  HRESULT STDMETHODCALLTYPE put_Handled(
  BOOL handled) = 0;
};

MIDL_INTERFACE("b29c7e28-fa79-41a8-8e44-65811c76dcb2")
ICoreWebView2AcceleratorKeyPressedEventHandler : public IUnknown {
public:
  virtual HRESULT STDMETHODCALLTYPE Invoke(
  ICoreWebView2Controller *sender,
  ICoreWebView2AcceleratorKeyPressedEventArgs *args) = 0;
};

MIDL_INTERFACE("4e8a3389-c9d8-4bd2-b6b5-124fee6cc14d")
ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler : public IUnknown {
public:
  virtual HRESULT STDMETHODCALLTYPE Invoke(
  HRESULT errorCode,
  ICoreWebView2Environment *result) = 0;
};

MIDL_INTERFACE("02fab84b-1428-4fb7-ad45-1b2e64736184")
ICoreWebView2CreateCoreWebView2CompositionControllerCompletedHandler : public IUnknown {
public:
  virtual HRESULT STDMETHODCALLTYPE Invoke(
  HRESULT errorCode,
  ICoreWebView2CompositionController *result) = 0;
};

MIDL_INTERFACE("9adbe429-f36d-432b-9ddc-f8881fbd76e3")
ICoreWebView2NavigationStartingEventHandler : public IUnknown {
public:
  virtual HRESULT STDMETHODCALLTYPE Invoke(
  ICoreWebView2 *sender,
  ICoreWebView2NavigationStartingEventArgs *args) = 0;
};

MIDL_INTERFACE("d33a35bf-1c49-4f98-93ab-006e0533fe1c")
ICoreWebView2NavigationCompletedEventHandler : public IUnknown {
public:
  virtual HRESULT STDMETHODCALLTYPE Invoke(
  ICoreWebView2 *sender,
  ICoreWebView2NavigationCompletedEventArgs *args) = 0;
};

MIDL_INTERFACE("d4c185fe-c81c-4989-97af-2d3fa7ab5651")
ICoreWebView2NewWindowRequestedEventHandler : public IUnknown {
public:
  virtual HRESULT STDMETHODCALLTYPE Invoke(
  ICoreWebView2 *sender,
  ICoreWebView2NewWindowRequestedEventArgs *args) = 0;
};

MIDL_INTERFACE("79e0aea4-990b-42d9-aa1d-0fcc2e5bc7f1")
ICoreWebView2ProcessFailedEventHandler : public IUnknown {
public:
  virtual HRESULT STDMETHODCALLTYPE Invoke(
  ICoreWebView2 *sender,
  ICoreWebView2ProcessFailedEventArgs *args) = 0;
};

MIDL_INTERFACE("57213f19-00e6-49fa-8e07-898ea01ecbd2")
ICoreWebView2WebMessageReceivedEventHandler : public IUnknown {
public:
  virtual HRESULT STDMETHODCALLTYPE Invoke(
  ICoreWebView2 *sender,
  ICoreWebView2WebMessageReceivedEventArgs *args) = 0;
};

MIDL_INTERFACE("9da43ccc-26e1-4dad-b56c-d8961c94c571")
ICoreWebView2CursorChangedEventHandler : public IUnknown {
public:
  virtual HRESULT STDMETHODCALLTYPE Invoke(
  ICoreWebView2CompositionController *sender,
  IUnknown *args) = 0;
};

MIDL_INTERFACE("697e05e9-3d8f-45fa-96f4-8ffe1ededaf5")
ICoreWebView2CapturePreviewCompletedHandler : public IUnknown {
public:
  virtual HRESULT STDMETHODCALLTYPE Invoke(
  HRESULT errorCode) = 0;
};

MIDL_INTERFACE("b99369f3-9b11-47b5-bc6f-8e7895fcea17")
ICoreWebView2AddScriptToExecuteOnDocumentCreatedCompletedHandler : public IUnknown {
public:
  virtual HRESULT STDMETHODCALLTYPE Invoke(
  HRESULT errorCode,
  LPCWSTR result) = 0;
};

MIDL_INTERFACE("49511172-cc67-4bca-9923-137112f4c4cc")
ICoreWebView2ExecuteScriptCompletedHandler : public IUnknown {
public:
  virtual HRESULT STDMETHODCALLTYPE Invoke(
  HRESULT errorCode,
  LPCWSTR result) = 0;
};

MIDL_INTERFACE("5c4889f0-5ef6-4c5a-952c-d8f1b92d0574")
ICoreWebView2CallDevToolsProtocolMethodCompletedHandler : public IUnknown {
public:
  virtual HRESULT STDMETHODCALLTYPE Invoke(
  HRESULT errorCode,
  LPCWSTR returnObjectAsJson) = 0;
};

MIDL_INTERFACE("76eceacb-0462-4d94-ac83-423a6793775e")
ICoreWebView2 : public IUnknown {
public:
  virtual  HRESULT STDMETHODCALLTYPE get_Settings(
  ICoreWebView2Settings **settings) = 0;
  virtual  HRESULT STDMETHODCALLTYPE get_Source(
  LPWSTR *uri) = 0;
  virtual HRESULT STDMETHODCALLTYPE Navigate(
  LPCWSTR uri) = 0;
  virtual HRESULT STDMETHODCALLTYPE NavigateToString(
  LPCWSTR htmlContent) = 0;
  virtual HRESULT STDMETHODCALLTYPE add_NavigationStarting(
  ICoreWebView2NavigationStartingEventHandler *eventHandler,
  EventRegistrationToken *token) = 0;
  virtual HRESULT STDMETHODCALLTYPE remove_NavigationStarting(
  EventRegistrationToken token) = 0;
  virtual HRESULT STDMETHODCALLTYPE add_ContentLoading(
  ICoreWebView2ContentLoadingEventHandler *eventHandler,
  EventRegistrationToken *token) = 0;
  virtual HRESULT STDMETHODCALLTYPE remove_ContentLoading(
  EventRegistrationToken token) = 0;
  virtual HRESULT STDMETHODCALLTYPE add_SourceChanged(
  ICoreWebView2SourceChangedEventHandler *eventHandler,
  EventRegistrationToken *token) = 0;
  virtual HRESULT STDMETHODCALLTYPE remove_SourceChanged(
  EventRegistrationToken token) = 0;
  virtual HRESULT STDMETHODCALLTYPE add_HistoryChanged(
  ICoreWebView2HistoryChangedEventHandler *eventHandler,
  EventRegistrationToken *token) = 0;
  virtual HRESULT STDMETHODCALLTYPE remove_HistoryChanged(
  EventRegistrationToken token) = 0;
  virtual HRESULT STDMETHODCALLTYPE add_NavigationCompleted(
  ICoreWebView2NavigationCompletedEventHandler *eventHandler,
  EventRegistrationToken *token) = 0;
  virtual HRESULT STDMETHODCALLTYPE remove_NavigationCompleted(
  EventRegistrationToken token) = 0;
  virtual HRESULT STDMETHODCALLTYPE add_FrameNavigationStarting(
  ICoreWebView2NavigationStartingEventHandler *eventHandler,
  EventRegistrationToken *token) = 0;
  virtual HRESULT STDMETHODCALLTYPE remove_FrameNavigationStarting(
  EventRegistrationToken token) = 0;
  virtual HRESULT STDMETHODCALLTYPE add_FrameNavigationCompleted(
  ICoreWebView2NavigationCompletedEventHandler *eventHandler,
  EventRegistrationToken *token) = 0;
  virtual HRESULT STDMETHODCALLTYPE remove_FrameNavigationCompleted(
  EventRegistrationToken token) = 0;
  virtual HRESULT STDMETHODCALLTYPE add_ScriptDialogOpening(
  ICoreWebView2ScriptDialogOpeningEventHandler *eventHandler,
  EventRegistrationToken *token) = 0;
  virtual HRESULT STDMETHODCALLTYPE remove_ScriptDialogOpening(
  EventRegistrationToken token) = 0;
  virtual HRESULT STDMETHODCALLTYPE add_PermissionRequested(
  ICoreWebView2PermissionRequestedEventHandler *eventHandler,
  EventRegistrationToken *token) = 0;
  virtual HRESULT STDMETHODCALLTYPE remove_PermissionRequested(
  EventRegistrationToken token) = 0;
  virtual HRESULT STDMETHODCALLTYPE add_ProcessFailed(
  ICoreWebView2ProcessFailedEventHandler *eventHandler,
  EventRegistrationToken *token) = 0;
  virtual HRESULT STDMETHODCALLTYPE remove_ProcessFailed(
  EventRegistrationToken token) = 0;
  virtual HRESULT STDMETHODCALLTYPE AddScriptToExecuteOnDocumentCreated(
  LPCWSTR javaScript,
  ICoreWebView2AddScriptToExecuteOnDocumentCreatedCompletedHandler *handler) = 0;
  virtual HRESULT STDMETHODCALLTYPE RemoveScriptToExecuteOnDocumentCreated(
  LPCWSTR id) = 0;
  virtual HRESULT STDMETHODCALLTYPE ExecuteScript(
  LPCWSTR javaScript,
  ICoreWebView2ExecuteScriptCompletedHandler *handler) = 0;
  virtual HRESULT STDMETHODCALLTYPE CapturePreview(
  COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT imageFormat,
  IStream *imageStream,
  ICoreWebView2CapturePreviewCompletedHandler *handler) = 0;
  virtual HRESULT STDMETHODCALLTYPE Reload( void) = 0;
  virtual HRESULT STDMETHODCALLTYPE PostWebMessageAsJson(
  LPCWSTR webMessageAsJson) = 0;
  virtual HRESULT STDMETHODCALLTYPE PostWebMessageAsString(
  LPCWSTR webMessageAsString) = 0;
  virtual HRESULT STDMETHODCALLTYPE add_WebMessageReceived(
  ICoreWebView2WebMessageReceivedEventHandler *handler,
  EventRegistrationToken *token) = 0;
  virtual HRESULT STDMETHODCALLTYPE remove_WebMessageReceived(
  EventRegistrationToken token) = 0;
  virtual HRESULT STDMETHODCALLTYPE CallDevToolsProtocolMethod(
  LPCWSTR methodName,
  LPCWSTR parametersAsJson,
  ICoreWebView2CallDevToolsProtocolMethodCompletedHandler *handler) = 0;
  virtual  HRESULT STDMETHODCALLTYPE get_BrowserProcessId(
  UINT32 *value) = 0;
  virtual  HRESULT STDMETHODCALLTYPE get_CanGoBack(
  BOOL *canGoBack) = 0;
  virtual  HRESULT STDMETHODCALLTYPE get_CanGoForward(
  BOOL *canGoForward) = 0;
  virtual HRESULT STDMETHODCALLTYPE GoBack( void) = 0;
  virtual HRESULT STDMETHODCALLTYPE GoForward( void) = 0;
  virtual HRESULT STDMETHODCALLTYPE GetDevToolsProtocolEventReceiver(
  LPCWSTR eventName,
  ICoreWebView2DevToolsProtocolEventReceiver **receiver) = 0;
  virtual HRESULT STDMETHODCALLTYPE Stop( void) = 0;
  virtual HRESULT STDMETHODCALLTYPE add_NewWindowRequested(
  ICoreWebView2NewWindowRequestedEventHandler *eventHandler,
  EventRegistrationToken *token) = 0;
  virtual HRESULT STDMETHODCALLTYPE remove_NewWindowRequested(
  EventRegistrationToken token) = 0;
  virtual HRESULT STDMETHODCALLTYPE add_DocumentTitleChanged(
  ICoreWebView2DocumentTitleChangedEventHandler *eventHandler,
  EventRegistrationToken *token) = 0;
  virtual HRESULT STDMETHODCALLTYPE remove_DocumentTitleChanged(
  EventRegistrationToken token) = 0;
  virtual  HRESULT STDMETHODCALLTYPE get_DocumentTitle(
  LPWSTR *title) = 0;
  virtual HRESULT STDMETHODCALLTYPE AddHostObjectToScript(
  LPCWSTR name,
  VARIANT *object) = 0;
  virtual HRESULT STDMETHODCALLTYPE RemoveHostObjectFromScript(
  LPCWSTR name) = 0;
  virtual HRESULT STDMETHODCALLTYPE OpenDevToolsWindow( void) = 0;
  virtual HRESULT STDMETHODCALLTYPE add_ContainsFullScreenElementChanged(
  ICoreWebView2ContainsFullScreenElementChangedEventHandler *eventHandler,
  EventRegistrationToken *token) = 0;
  virtual HRESULT STDMETHODCALLTYPE remove_ContainsFullScreenElementChanged(
  EventRegistrationToken token) = 0;
  virtual  HRESULT STDMETHODCALLTYPE get_ContainsFullScreenElement(
  BOOL *containsFullScreenElement) = 0;
  virtual HRESULT STDMETHODCALLTYPE add_WebResourceRequested(
  ICoreWebView2WebResourceRequestedEventHandler *eventHandler,
  EventRegistrationToken *token) = 0;
  virtual HRESULT STDMETHODCALLTYPE remove_WebResourceRequested(
  EventRegistrationToken token) = 0;
  virtual HRESULT STDMETHODCALLTYPE AddWebResourceRequestedFilter(
  const LPCWSTR uri,
  const COREWEBVIEW2_WEB_RESOURCE_CONTEXT resourceContext) = 0;
  virtual HRESULT STDMETHODCALLTYPE RemoveWebResourceRequestedFilter(
  const LPCWSTR uri,
  const COREWEBVIEW2_WEB_RESOURCE_CONTEXT resourceContext) = 0;
  virtual HRESULT STDMETHODCALLTYPE add_WindowCloseRequested(
  ICoreWebView2WindowCloseRequestedEventHandler *eventHandler,
  EventRegistrationToken *token) = 0;
  virtual HRESULT STDMETHODCALLTYPE remove_WindowCloseRequested(
  EventRegistrationToken token) = 0;
};

MIDL_INTERFACE("9E8F0CF8-E670-4B5E-B2BC-73E061E3184C")
ICoreWebView2_2 : public ICoreWebView2 {
public:
  virtual HRESULT STDMETHODCALLTYPE add_WebResourceResponseReceived(
  ICoreWebView2WebResourceResponseReceivedEventHandler *eventHandler,
  EventRegistrationToken *token) = 0;
  virtual HRESULT STDMETHODCALLTYPE remove_WebResourceResponseReceived(
  EventRegistrationToken token) = 0;
  virtual HRESULT STDMETHODCALLTYPE NavigateWithWebResourceRequest(
  ICoreWebView2WebResourceRequest *request) = 0;
  virtual HRESULT STDMETHODCALLTYPE add_DOMContentLoaded(
  ICoreWebView2DOMContentLoadedEventHandler *eventHandler,
  EventRegistrationToken *token) = 0;
  virtual HRESULT STDMETHODCALLTYPE remove_DOMContentLoaded(
  EventRegistrationToken token) = 0;
  virtual  HRESULT STDMETHODCALLTYPE get_CookieManager(
  ICoreWebView2CookieManager **cookieManager) = 0;
  virtual  HRESULT STDMETHODCALLTYPE get_Environment(
  ICoreWebView2Environment **environment) = 0;
};

MIDL_INTERFACE("4d00c0d1-9434-4eb6-8078-8697a560334f")
ICoreWebView2Controller : public IUnknown {
public:
  virtual  HRESULT STDMETHODCALLTYPE get_IsVisible(
  BOOL *isVisible) = 0;
  virtual  HRESULT STDMETHODCALLTYPE put_IsVisible(
  BOOL isVisible) = 0;
  virtual  HRESULT STDMETHODCALLTYPE get_Bounds(
  RECT *bounds) = 0;
  virtual  HRESULT STDMETHODCALLTYPE put_Bounds(
  RECT bounds) = 0;
  virtual  HRESULT STDMETHODCALLTYPE get_ZoomFactor(
  double *zoomFactor) = 0;
  virtual  HRESULT STDMETHODCALLTYPE put_ZoomFactor(
  double zoomFactor) = 0;
  virtual HRESULT STDMETHODCALLTYPE add_ZoomFactorChanged(
  ICoreWebView2ZoomFactorChangedEventHandler *eventHandler,
  EventRegistrationToken *token) = 0;
  virtual HRESULT STDMETHODCALLTYPE remove_ZoomFactorChanged(
  EventRegistrationToken token) = 0;
  virtual HRESULT STDMETHODCALLTYPE SetBoundsAndZoomFactor(
  RECT bounds,
  double zoomFactor) = 0;
  virtual HRESULT STDMETHODCALLTYPE MoveFocus(
  COREWEBVIEW2_MOVE_FOCUS_REASON reason) = 0;
  virtual HRESULT STDMETHODCALLTYPE add_MoveFocusRequested(
  ICoreWebView2MoveFocusRequestedEventHandler *eventHandler,
  EventRegistrationToken *token) = 0;
  virtual HRESULT STDMETHODCALLTYPE remove_MoveFocusRequested(
  EventRegistrationToken token) = 0;
  virtual HRESULT STDMETHODCALLTYPE add_GotFocus(
  ICoreWebView2FocusChangedEventHandler *eventHandler,
  EventRegistrationToken *token) = 0;
  virtual HRESULT STDMETHODCALLTYPE remove_GotFocus(
  EventRegistrationToken token) = 0;
  virtual HRESULT STDMETHODCALLTYPE add_LostFocus(
  ICoreWebView2FocusChangedEventHandler *eventHandler,
  EventRegistrationToken *token) = 0;
  virtual HRESULT STDMETHODCALLTYPE remove_LostFocus(
  EventRegistrationToken token) = 0;
  virtual HRESULT STDMETHODCALLTYPE add_AcceleratorKeyPressed(
  ICoreWebView2AcceleratorKeyPressedEventHandler *eventHandler,
  EventRegistrationToken *token) = 0;
  virtual HRESULT STDMETHODCALLTYPE remove_AcceleratorKeyPressed(
  EventRegistrationToken token) = 0;
  virtual  HRESULT STDMETHODCALLTYPE get_ParentWindow(
  HWND *parentWindow) = 0;
  virtual  HRESULT STDMETHODCALLTYPE put_ParentWindow(
  HWND parentWindow) = 0;
  virtual HRESULT STDMETHODCALLTYPE NotifyParentWindowPositionChanged( void) = 0;
  virtual HRESULT STDMETHODCALLTYPE Close( void) = 0;
  virtual  HRESULT STDMETHODCALLTYPE get_CoreWebView2(
  ICoreWebView2 **coreWebView2) = 0;
};

MIDL_INTERFACE("c979903e-d4ca-4228-92eb-47ee3fa96eab")
ICoreWebView2Controller2 : public ICoreWebView2Controller {
public:
  virtual  HRESULT STDMETHODCALLTYPE get_DefaultBackgroundColor(
  COREWEBVIEW2_COLOR *value) = 0;
  virtual  HRESULT STDMETHODCALLTYPE put_DefaultBackgroundColor(
  COREWEBVIEW2_COLOR value) = 0;
};

MIDL_INTERFACE("3df9b733-b9ae-4a15-86b4-eb9ee9826469")
ICoreWebView2CompositionController : public IUnknown {
public:
  virtual  HRESULT STDMETHODCALLTYPE get_RootVisualTarget(
  IUnknown **target) = 0;
  virtual  HRESULT STDMETHODCALLTYPE put_RootVisualTarget(
  IUnknown *target) = 0;
  virtual HRESULT STDMETHODCALLTYPE SendMouseInput(
  COREWEBVIEW2_MOUSE_EVENT_KIND eventKind,
  COREWEBVIEW2_MOUSE_EVENT_VIRTUAL_KEYS virtualKeys,
  UINT32 mouseData,
  POINT point) = 0;
  virtual HRESULT STDMETHODCALLTYPE SendPointerInput(
  COREWEBVIEW2_POINTER_EVENT_KIND eventKind,
  ICoreWebView2PointerInfo *pointerInfo) = 0;
  virtual  HRESULT STDMETHODCALLTYPE get_Cursor(
  HCURSOR *cursor) = 0;
  virtual  HRESULT STDMETHODCALLTYPE get_SystemCursorId(
  UINT32 *systemCursorId) = 0;
  virtual HRESULT STDMETHODCALLTYPE add_CursorChanged(
  ICoreWebView2CursorChangedEventHandler *eventHandler,
  EventRegistrationToken *token) = 0;
  virtual HRESULT STDMETHODCALLTYPE remove_CursorChanged(
  EventRegistrationToken token) = 0;
};

MIDL_INTERFACE("b96d755e-0319-4e92-a296-23436f46a1fc")
ICoreWebView2Environment : public IUnknown {
public:
  virtual HRESULT STDMETHODCALLTYPE CreateCoreWebView2Controller(
  HWND parentWindow,
  ICoreWebView2CreateCoreWebView2ControllerCompletedHandler *handler) = 0;
  virtual HRESULT STDMETHODCALLTYPE CreateWebResourceResponse(
  IStream *content,
  int statusCode,
  LPCWSTR reasonPhrase,
  LPCWSTR headers,
  ICoreWebView2WebResourceResponse **response) = 0;
  virtual  HRESULT STDMETHODCALLTYPE get_BrowserVersionString(
  LPWSTR *versionInfo) = 0;
  virtual HRESULT STDMETHODCALLTYPE add_NewBrowserVersionAvailable(
  ICoreWebView2NewBrowserVersionAvailableEventHandler *eventHandler,
  EventRegistrationToken *token) = 0;
  virtual HRESULT STDMETHODCALLTYPE remove_NewBrowserVersionAvailable(
  EventRegistrationToken token) = 0;
};

MIDL_INTERFACE("41f3632b-5ef4-404f-ad82-2d606c5a9a21")
ICoreWebView2Environment2 : public ICoreWebView2Environment {
public:
  virtual HRESULT STDMETHODCALLTYPE CreateWebResourceRequest(
  LPCWSTR uri,
  LPCWSTR Method,
  IStream *postData,
  LPCWSTR Headers,
  ICoreWebView2WebResourceRequest **value) = 0;
};

MIDL_INTERFACE("80a22ae3-be7c-4ce2-afe1-5a50056cdeeb")
ICoreWebView2Environment3 : public ICoreWebView2Environment2 {
public:
  virtual HRESULT STDMETHODCALLTYPE CreateCoreWebView2CompositionController(
  HWND ParentWindow,
  ICoreWebView2CreateCoreWebView2CompositionControllerCompletedHandler *handler) = 0;
  virtual HRESULT STDMETHODCALLTYPE CreateCoreWebView2PointerInfo(
  ICoreWebView2PointerInfo **value) = 0;
};

typedef HRESULT(STDAPICALLTYPE *CreateCoreWebView2EnvironmentWithOptionsFn)(
    PCWSTR browserExecutableFolder, PCWSTR userDataFolder,
    ICoreWebView2EnvironmentOptions *environmentOptions,
    ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler *environmentCreatedHandler);
