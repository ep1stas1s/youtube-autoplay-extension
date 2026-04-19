# 유튜브 탭 순차 재생 확장 프로그램 설계

## 목표

현재 Chrome 창에 열려 있는 탭을 스캔해 재생 가능한 YouTube 영상 탭만 목록으로 보여주는 Manifest V3 Chrome 확장 프로그램을 만든다. 사용자는 팝업에서 목록 순서를 드래그앤드롭으로 바꿀 수 있고, 시작 버튼을 누르면 선택된 순서대로 탭을 활성화하며 영상을 순차 재생한다.

일반 롱폼 YouTube 영상과 Shorts를 모두 지원한다. YouTube 메인 페이지, 검색 결과, 채널 페이지, 구독 페이지처럼 실제 영상이 아닌 페이지는 목록에서 제외한다.

## 사용자 흐름

1. 사용자가 확장 프로그램 아이콘을 클릭한다.
2. 팝업이 현재 Chrome 창의 탭을 스캔한다.
3. 팝업은 감지된 YouTube 영상 탭을 현재 탭 index 기준으로 왼쪽에서 오른쪽 순서대로 보여준다.
4. 사용자는 목록 항목을 드래그앤드롭으로 재정렬할 수 있다.
5. 사용자가 시작 버튼을 누른다.
6. 확장 프로그램은 선택된 큐의 첫 번째 탭을 활성화하고 재생을 시작한다.
7. 현재 영상이 끝나면 다음 탭을 활성화하고 재생한다.
8. 큐에 있는 탭이 닫혔거나, 더 이상 YouTube 영상 페이지가 아니거나, 이미 끝난 상태라면 해당 항목을 건너뛰고 다음 항목으로 이동한다.
9. 마지막 영상이 끝나면 별도 알림 없이 재생 제어를 종료한다.

## 범위

포함한다:

- Chrome Manifest V3 확장 프로그램 구조.
- 현재 YouTube 영상 탭을 스캔하고 목록화하는 팝업 UI.
- 팝업 안의 드래그앤드롭 재정렬.
- 선택된 큐를 background service worker로 전달하는 시작 버튼.
- 탭 활성화와 다음 영상 이동을 관리하는 background 큐 컨트롤러.
- YouTube 영상 페이지를 검사하고, 재생을 시작하고, 완료 이벤트를 보고하는 content script.
- `youtube.com/watch?v=...` 지원.
- `youtube.com/shorts/...` 지원.
- 영상이 아닌 YouTube 페이지 필터링.
- 수동 검증 체크리스트.

첫 버전에서 제외한다:

- 팝업 세션을 넘어서 재생 순서를 저장하는 기능.
- 재생 시작 후 큐를 편집하는 기능.
- 팝업의 일시정지, 재개, 중지, 이전, 다음 버튼.
- 여러 Chrome 창의 큐 병합.
- 브라우저 재시작 후 복구.
- 완료된 URL의 세션 간 추적.
- 사용자 지정 단축키.

## 아키텍처

확장 프로그램 소스는 `extension/` 디렉터리 아래에 둔다.

### `manifest.json`

Manifest V3 확장 프로그램을 정의한다.

책임:

- 팝업을 등록한다.
- background service worker를 등록한다.
- YouTube 탭 접근 권한을 선언한다.
- 탭 조회, 탭 활성화, 탭 메시징에 필요한 권한을 선언한다.
- background service worker idle shutdown 이후 같은 브라우저 세션 안에서 큐 상태를 복구할 수 있도록 session storage 권한을 선언한다.

예상 권한:

- `tabs`
- `scripting`
- `storage`
- `https://www.youtube.com/*` 및 `https://youtube.com/*`에 대한 host permission

### 팝업

파일:

- `popup.html`
- `popup.css`
- `popup.js`

책임:

- 현재 창의 탭을 조회한다.
- 초기 스캔 시 Chrome 탭 index 순서를 유지한다.
- content script에 상세 검사를 요청하기 전에 URL 기준으로 YouTube 영상 후보를 먼저 필터링한다.
- 다음 상태를 렌더링한다:
  - 스캔 중
  - 재생 가능한 영상 없음
  - 재생 가능한 영상 목록
  - 필요한 경우 스캔 오류
- 각 영상을 제목과 `영상` 또는 `Shorts` 같은 짧은 유형 라벨로 표시한다.
- 사용자가 목록 순서를 드래그앤드롭으로 바꿀 수 있게 한다.
- 시작 버튼을 누르면 최종 큐 순서를 background service worker로 보낸다.

재정렬된 목록은 팝업 메모리에만 유지한다. 팝업을 다시 열면 현재 탭 순서 기준으로 새로 스캔한다.

### Background Service Worker

파일:

- `background.js`

책임:

- 팝업에서 재생 큐를 받는다.
- 재생 중인 큐를 메모리에 보관한다.
- 현재 큐 항목의 탭을 재생 전에 활성화한다.
- 활성화된 큐 탭의 content script로 재생 명령을 보낸다.
- content script로부터 완료 메시지를 받는다.
- 유효하지 않거나, 닫혔거나, 접근할 수 없거나, 영상이 아니거나, 이미 끝난 항목을 건너뛴다.
- 큐가 끝날 때까지 다음 항목으로 이동한다.
- Manifest V3 service worker가 idle shutdown되어도 같은 브라우저 세션 안에서는 큐를 이어갈 수 있도록 `chrome.storage.session`에 작은 queue state를 저장한다.

Manifest V3 service worker는 잠들 수 있으므로 큐 상태는 작고 단순하게 유지한다. 저장 대상은 현재 큐, 현재 index, 현재 항목, 다음 resume index, run id 정도로 제한한다. 이 저장소는 session-scoped이므로 service worker idle shutdown 복구만 목표로 하며, 브라우저 재시작 후 복구는 지원하지 않는다.

### Content Script

파일:

- `content.js`

책임:

- 현재 YouTube 페이지가 실제 재생 가능한 영상 페이지인지 판단한다.
- 가능한 경우 영상 제목을 읽는다.
- URL을 기준으로 일반 영상과 Shorts를 구분한다.
- 페이지의 `video` 요소로 재생을 시작한다.
- 활성 `video` 요소의 `ended` 이벤트를 감지한다.
- 완료 상태를 background service worker로 보고한다.
- 페이지가 재생 가능하지 않은 경우 이를 보고한다.

content script는 YouTube의 변동이 큰 DOM 컨트롤보다 네이티브 `HTMLVideoElement` API를 우선 사용한다.

## 데이터 모델

팝업은 다음 형태의 큐 항목을 보낸다:

```json
{
  "tabId": 123,
  "windowId": 456,
  "url": "https://www.youtube.com/watch?v=example",
  "title": "예시 제목",
  "kind": "video"
}
```

`kind`는 `video` 또는 `shorts`다.

background service worker는 `tabId`를 기본 재생 대상으로 사용한다. 각 항목을 재생하기 전에 탭이 여전히 존재하는지, URL이 여전히 재생 가능한 YouTube 영상인지 확인한다.

background service worker의 runtime queue state는 `chrome.storage.session`에도 같은 세션 범위로 저장한다. 새 큐가 시작되거나, 현재 항목에서 대기하거나, 큐가 종료될 때 저장 상태를 갱신한다. 겹치는 start 요청이 들어와도 이전 run의 비동기 저장이 새 run의 저장 상태를 덮어쓰지 않도록 storage write는 순서대로 처리하고 run id를 다시 확인한다.

## URL 규칙

재생 대상으로 포함한다:

- `https://www.youtube.com/watch?v=...`
- `https://youtube.com/watch?v=...`
- `https://www.youtube.com/shorts/...`
- `https://youtube.com/shorts/...`

제외한다:

- YouTube 홈.
- 검색 결과.
- 채널 페이지.
- 직접적인 watch URL이 아닌 playlist 페이지.
- 구독, 기록, 보관함 페이지.
- YouTube가 아닌 모든 URL.

## 재생 동작

확장 프로그램은 각 영상을 재생하기 전에 해당 탭을 활성화한다. 이는 사용자가 요청한 핵심 동작이며, Chrome 자동재생 정책 측면에서도 더 예측 가능하다.

재생 시작 절차:

1. background service worker가 탭을 활성화한다.
2. background service worker가 content script로 `play` 명령을 보낸다.
3. content script가 활성 `video` 요소를 찾는다.
4. 영상이 이미 끝난 상태라면 content script가 `ended`를 보고한다.
5. 그렇지 않으면 content script가 `video.play()`를 호출하고 `ended` listener를 붙인다.
6. `ended` 이벤트가 발생하면 content script가 완료를 보고한다.

브라우저가 사용자 상호작용을 요구해 `video.play()`가 실패하면 탭은 활성화된 상태로 둔다. 이 경우 자동으로 다음 큐로 넘어가지 않는다. 자동으로 건너뛰면 사용자가 의도한 영상을 놓칠 수 있기 때문이다.

## 오류 처리

- 접근할 수 없는 탭은 스캔 결과에서 제외한다.
- content script 검사에 실패한 탭은 URL이 명확히 재생 대상이 아닌 경우 스캔 결과에서 제외한다.
- 제목을 읽을 수 없는 영상은 URL 기반 fallback 라벨로 표시한다.
- 닫힌 큐 탭은 건너뛴다.
- URL이 비영상 페이지로 바뀐 큐 탭은 건너뛴다.
- 이미 끝난 영상은 재생 단계에서 건너뛴다.
- 활성 `video` 요소를 찾을 수 없으면 해당 큐 항목을 건너뛴다.
- Chrome 자동재생 정책으로 재생이 차단되면 현재 탭을 활성 상태로 두고 큐 진행을 멈춘다.
- service worker idle shutdown 이후 완료 메시지가 도착하면 session storage에 남은 queue state를 복원하고 다음 항목으로 이동한다.
- 마지막 큐 항목이 끝나면 별도 알림 없이 종료한다.

## 테스트와 검증

이 기능은 Chrome 확장 API와 실제 YouTube 재생에 의존하므로 첫 버전은 집중된 수동 검증 체크리스트를 사용한다.

수동 확인 항목:

- 일반 `watch` URL이 팝업 목록에 표시된다.
- Shorts URL이 팝업 목록에 표시된다.
- YouTube 홈, 검색, 채널 등 비영상 페이지가 제외된다.
- 초기 목록이 Chrome 탭 순서대로 왼쪽에서 오른쪽으로 표시된다.
- 드래그앤드롭이 시작 전 재생 순서를 바꾼다.
- 시작 버튼이 재정렬된 목록의 첫 항목부터 재생을 시작한다.
- 확장 프로그램이 재생 전에 각 탭을 활성화한다.
- 영상이 끝나면 다음 큐 탭이 활성화되고 재생된다.
- 닫힌 큐 탭은 건너뛴다.
- 비영상 URL로 바뀐 큐 탭은 건너뛴다.
- 마지막 영상 이후 큐가 조용히 종료된다.

## 구현 메모

- 모든 확장 프로그램 소스 파일은 `extension/` 안에 둔다.
- 브라우저 재시작 복구용 persistent storage는 사용하지 않는다.
- background queue state는 service worker idle shutdown 복구를 위해 `chrome.storage.session`에만 저장한다.
- 팝업 상태는 `popup.js` 안에만 둔다.
- 재생 상태의 authoritative controller는 `background.js`에 두고, session storage는 같은 브라우저 세션 안의 복구용 snapshot으로만 사용한다.
- content script는 직접 `HTMLVideoElement` API를 사용한다.
- UI 의존성 없이 브라우저 기본 drag-and-drop을 사용한다.
