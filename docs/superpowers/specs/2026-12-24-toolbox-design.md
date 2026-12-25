# ToolBox 설계: 켜진 도구를 한곳에서 관리하고, 입력은 도구가 직접 정한다

- **작성일**: 2026-12-24
- **기준 커밋**: `main` `7da0bf8` (#313)
- **상태**: 승인됨 (2026-12-24)
- **앞선 문서**: `2026-12-18-command-editor-architecture-design.md`, `2026-12-20-clean-editor-architecture-design.md`, `2026-12-21-editor-abstraction-refinement-design.md`, `2026-12-23-editor-architecture-guide-design.md`
- **먼저 만들 설계**: `2026-12-24-editor-concept-design.md`(편집). 문서를 바꾸는 일의 시작, 확정, 취소를 한곳으로 모은다. 이 문서는 그것이 끝난 상태에서 시작한다.

파일 경로는 따로 적지 않으면 `examples/showcase/src/` 기준이다. "SDK"는 `packages/fast-mesh-wasm/src/editor/`(`fast-mesh-wasm/editor`)를 말한다.

---

## 1. 왜 하는가

### 요청

1. 켜진 도구를 한곳에서 관리한다.
2. React는 UI 연결만 한다. 에디터 상태는 EditorCore의 `EditorState`가, 메시는 메시에 맞는 객체가 관리한다.
3. `ToolBox`가 도구를 담고, 지금 켜진 것은 `ToolBoxState`가 된다.
4. 도구마다 입력이 다르다. 그 입력은 도구 안에서 정한다.
5. 도구 안에 하위 도구가 있다(Sculpt 안의 `InflateTool` 등). 하위 도구도 자기 입력을 가진다.

### 지금 생기는 문제

`main`을 빌드해서 실제 화면으로 확인했다.

| 하는 일 | 지금 결과 |
|---|---|
| 브러시를 켜고 패널을 X로 닫은 뒤 드래그 | 브러시가 켜져 있어서 메시가 조각된다 |
| 브러시를 켠 채 Boolean 패널을 열고 드래그 | 둘 다 켜져 있어서 메시가 조각된다 |
| 브러시를 켠 채 면 선택 브러시로 드래그 | 면은 0개 선택되고 메시가 조각된다(브러시가 꺼져 있으면 301개 선택) |
| 팔레트에서 박스 선택, 조건 선택, 면 돌출, FFD, 드레인 홀, 격자 채우기 실행 | 탭만 바뀌고 패널이 열리지 않는다 |
| 열린 패널이 없을 때 Print 탭 클릭 | Select 도구들이 나온다 |

원인은 "켜짐"이 여러 곳에 있다는 것이다. 열린 패널은 `view.activeTool`에, 켜진 입력은 `EditorTools`의 서로 독립된 플래그 11개에 있다. 도구 하나를 켤 때 나머지를 끄는 일은 20개가 넘는 파일이 손으로 한다. 한 곳이라도 빠뜨리면 위와 같은 일이 생긴다.

### 이미 있는 것

- SDK의 `PointerRouter`는 처리기에게 순서대로 묻는다. `pass`면 다음으로 넘기고, `consume`이면 멈추고, `capture`면 그 처리기가 끝까지 잡는다. 책임 연쇄가 필요로 하는 동작은 이미 있다.
- `ToolDefinition`에 `input` 자리가 있지만 쇼케이스는 쓰지 않는다. 실제 입력은 화면에 붙은 React 훅이 자리를 찾아 꽂는다.
- 메시는 이미 맞는 객체가 관리한다. `EditorDocument`가 목록, 이름, 색, 선택, 그룹을, `SceneStore`가 형상과 되돌리기를 맡는다.

---

## 2. 목표, 하지 않는 것, 피할 것

### 목표

1. 켜진 도구와 하위 도구의 유일한 원본은 `ToolBoxState`다. 두 도구의 입력이 동시에 켜진 상태는 만들 수 없다.
2. 도구 하나를 이해하려면 그 도구의 클래스만 읽으면 된다. 입력, 설정값, 안내 문구, 켜져 있는 동안 3D 화면이 달라지는 점이 모두 그 안에 있다.
3. 하위 도구도 같은 방식으로 자기 입력을 가진다.
4. React 컴포넌트는 상태를 읽고 `editor`와 도구의 함수를 부르기만 한다. 포인터 처리와 스트로크 진행은 React 밖에 있다.
5. 1절 표의 다섯 가지가 모두 고쳐진다.

### 하지 않는 것

- 되돌리기 구조를 바꾸지 않는다. 도구별 적용/취소나 두 번째 되돌리기 목록을 만들지 않는다.
- 브러시 계산과 스트로크 타이밍을 바꾸지 않는다. 코드의 자리만 옮긴다.
- 실행 명령(`editor.commands.*`, `CommandBus`)의 이름과 하는 일은 바꾸지 않는다. `CommandRunner`가 되돌리기 단계를 여닫는 방법은 편집 설계가 바꾼다.
- 도구별 단축키를 새로 만들지 않는다. 나중에 `ToolInput`에 넣을 수 있다.
- 패널 입력칸의 임시 값(실행 버튼을 누르기 전에 고른 숫자나 방식)은 React에 둔다. 이 설계가 옮기는 것은 켜짐, 화면 입력, 그리고 지금 `EditorTools`에 있는 값이다. 조각 패널의 크기, 세기, 감쇠는 화면 입력이 바로 쓰는 값이라서 옮긴다.
- 도구가 아닌 작은 저장소(메시 정보, 격자 미리보기)는 그대로 둔다. Create, Text, Relief 대화상자는 도구가 된다(5.7절).
- CT(Voxel) 화면의 동작과 Rust 코드는 바꾸지 않는다. `volumeMpr` 값의 자리만 뷰로 바뀌므로, 그 값을 읽고 쓰는 코드만 고친다(4단계).
- 큰 메시에서 Worker 스트로크가 뭉쳐서 반영되는 문제는 이 설계로 고치지 않는다. 편집 설계의 2단계 전에 별도 PR로 고친다(7절).

### 피할 것 (이렇게 되면 실패)

- 모든 상태를 저장소 하나로 합쳐서, 값 하나가 바뀔 때마다 모든 화면이 다시 계산된다.
- 옛 플래그와 `ToolBoxState`가 둘 다 쓰기 가능한 채로 남는다.
- 도구를 하나 추가하려면 여전히 여러 파일을 고쳐야 한다.
- 첫 화면에서 받는 코드가 늘어난다.
- 브러시 감이 달라진다.

---

## 3. 제약

1. **SDK 순수성**: `fast-mesh-wasm/editor`는 React, DOM, three, wasm 연결 코드를 import하지 않는다.
2. **쇼케이스 층 규칙**: `editor-core/`는 `features/`, `viewport/`, `shell/`을 import하지 않는다. `viewport/`는 `features/`를 import하지 않는다. `features/` 사이에 순환이 없다. `editor.ts`는 140줄 이하다. 모두 `test/architecture-boundaries.test.ts`가 지킨다.
3. **첫 화면 코드**(`app/`, `editors/`, `shell/`, `viewport/`)는 필요할 때 불러오는 기능 묶음의 코드를 정적으로 import하지 않는다(`test/lazy-chunk.test.ts`). 따라서 도구 클래스도 import할 수 없다.
4. **초당 60번 바뀌는 값**(커서 위치, 드래그 중 상태)은 React가 구독하는 저장소에 넣지 않는다.
5. **저장 형식**: 설정 파일(`fm.showcase.settings.v1`)과 프로젝트 파일의 키와 모양은 그대로다. 지금 저장하지 않는 값은 앞으로도 저장하지 않는다.
6. **공개 API**: 배포된 npm API는 깨지 않는다. `fast-mesh-wasm/editor`는 아직 배포된 적이 없다(npm의 `0.8.0`에 이 진입점이 없다). 그래서 `ToolManager`, `ToolDefinition`, `ToolSession`, `ToolContext`, `ToolHost`, `ToolSelectionMode`는 바꿔도 된다.
7. **화면 요소 이름**: 브라우저 검사가 쓰는 `data-*` 속성과 `test-hook`이 돌려주는 모양은 그대로 둔다.

---

## 4. 검토한 방법

| 방법 | 좋은 점 | 나쁜 점 | 결정 |
|---|---|---|---|
| **1. 켜진 도구를 한곳에서 관리** | 위 문제의 원인이 사라진다 | 도구를 켜고 끄는 코드를 모두 옮겨야 한다 | **선택됨** |
| 2. 스트로크 코드만 도구 객체로 옮기기 | 가장 큰 훅이 정리된다 | 켜짐이 여러 곳에 남아서 위 문제가 그대로다 | 1에 포함 |
| 3. 증상만 고치기 | 가장 빠르다 | 다음 도구를 추가할 때 다시 생긴다 | 제외 |

1번을 고르면서 요청에 더해진 것이 "도구가 자기 입력과 하위 도구를 직접 가진다"이다. 이를 만드는 방법은 두 가지였다.

- **지금의 `ToolManager`를 늘리기**: 도구가 설정 객체라서 자기 상태를 둘 자리가 없고, 하위 도구 개념도 없다.
- **`ToolBox`와 `Tool` 클래스로 바꾸기**: 상태, 입력, 하위 도구를 한 클래스가 가진다. 요청한 구조와 같고 아직 배포되지 않은 API라서 깨지는 사용자가 없다. **이쪽으로 한다.**

---

## 5. 설계

### 5.1 전체 그림

```
Editor (SDK의 BaseEditorCore를 확장)
├─ state: EditorState                 세 저장소를 묶는 이름
│   ├─ document: EditorDocument       메시 목록·이름·색·선택·그룹, 여러 도구가 함께 쓰는 결과
│   ├─ view: EditorView               카메라, 테마, 탭, 패널 보임, 표시 설정
│   └─ toolbox: ToolBox               도구 상자
│       ├─ ToolBoxState { tool, subTool }      켜진 도구의 유일한 원본
│       └─ 도구들
│           ├─ SculptTool             크기, 감쇠, 방식, 대칭, 대상 메시 + 공통 입력
│           │   ├─ InflateTool        세기 + 스트로크 입력
│           │   ├─ GrabTool           세기 + 잡아끌기 입력
│           │   ├─ …브러시 10개
│           │   └─ MaskTool           크기 + 칠하기 입력
│           ├─ FaceSelectTool         박스, 올가미, 브러시, …
│           └─ …
├─ store: SceneStore                  메시 형상, 되돌리기 (지금 그대로)
├─ edits: Edits                       문서를 바꾸는 일의 시작, 확정, 취소 (편집 설계)
├─ commands                           실행 명령 (지금 그대로)
└─ pointer: PointerRouter             입력을 순서대로 묻는다 (지금 그대로)

React: 상태를 읽고 editor.openTool(), sculpt.setRadius() 같은 함수를 부른다
```

`EditorState`는 세 저장소를 하나로 합치지 않는다. 합치면 값 하나가 바뀔 때마다 화면의 모든 선택자가 다시 돈다. `editor.document`, `editor.view`, `editor.toolbox`는 같은 객체를 가리키는 짧은 이름으로 남는다. 지금의 세 번째 저장소 `EditorTools`(값 33개가 섞여 있음)는 없어진다. 지금 `editor.state`는 문서를 가리키는데 테스트 두 곳만 쓰므로 뜻을 바꿔도 된다.

### 5.2 값을 어디에 둘지 정하는 기준

| 누가 읽는가 | 자리 | 예 |
|---|---|---|
| 도구 하나만. 하위 도구 여러 개가 함께 쓰는 값도 여기 | 그 도구 | 브러시 크기와 방식, FFD 격자 칸 수 |
| 하위 도구 하나만 | 그 하위 도구 | 브러시마다 다른 세기 |
| 여러 도구, 실행 명령, 첫 화면 코드 | 문서 | 선택한 면, 마스크, 단면 |
| 실행할 때 쓰는 값인데 패널, 팔레트, 3D 핸들이 함께 바꾸는 것 | 그 명령의 상태 | 절단 축과 위치 |
| 화면을 보는 방식 | 뷰 | 테마, 패널 보임, 표시할 결함 종류 |
| 무엇이 켜져 있는지 | `ToolBoxState` | `{ tool: "sculpt", subTool: "inflate" }` |

### 5.3 `Tool`

SDK에 둔다. React와 three를 모른다.

```ts
// PointerRouter의 처리기에서 도구가 정할 것만 고른 것
type ToolInput = Pick<InteractionHandler,
  "enabled" | "locksNavigation" | "onPointer" | "onTap" | "onWheel" | "onContextMenu" | "onCaptureLost">;

abstract class Tool<TState extends object = object> extends ExternalStore<TState> {
  abstract readonly id: string;
  /** 하위 도구. 한 번에 하나만 켜진다. */
  readonly subTools: readonly Tool[] = [];
  /** 포인터를 어떻게 받는지. "pass"를 돌려주면 다음 차례로 넘어간다. */
  readonly input: ToolInput | null = null;
  /** 도구를 열 때 켤 하위 도구. last는 지난번에 이 도구를 떠날 때 켜져 있던 것. */
  initialSubTool(last: string | null): string | null { return last; }
  onOpen(signal: AbortSignal): void {}
  onClose(): void {}
}
```

- 도구는 작은 저장소이기도 하다. `ExternalStore`(지금 `editor-core/state/external-store.ts`, 35줄)를 SDK로 옮겨 그 위에 만든다.
- 도구는 에디터가 살아 있는 동안 계속 있다. 닫아도 설정값이 남는 이유다.
- `signal`은 도구를 떠날 때 끊긴다. 비동기 결과(Worker 광선 검사 등)를 받은 도구는 `signal.aborted`를 확인하고, 끊겼으면 결과를 버린다. 다만 이미 시작한 스트로크는 버리지 않는다. 지금처럼 그때까지 칠한 것을 되돌리기 한 단계로 마저 반영한다.
- 도구가 문서를 바꿀 때는 `editor.edits.begin({ …, signal })`로 편집을 열거나 `runner.run`을 부른다. 도구를 떠날 때까지 확정하지 않은 편집은 `signal`이 끊기면서 취소된다.
- 단계는 두 개(도구, 하위 도구)까지만 둔다.

쇼케이스는 화면에 관한 것을 더한 `ShowcaseTool`을 `editor-core/`에 둔다.

```ts
/** 켜져 있는 동안 3D 화면이 평소와 달라지는 점. 적지 않은 것은 평소와 같다. */
interface ToolViewport {
  readonly takesClicks: boolean;     // 메시를 클릭해도 선택이 바뀌지 않는다
  readonly hidesGizmo: boolean;
  readonly crosshair: boolean;
  readonly keepsSelection: boolean;  // 빈 곳을 클릭해도 선택이 풀리지 않는다
  readonly blocksHandles: boolean;   // 단면·CT 슬라이스 핸들을 잡을 수 없다
  readonly gizmoKeysLeave: boolean;  // T/R/S를 누르면 하위 도구가 꺼진다
}

abstract class ShowcaseTool<TState extends object = object> extends Tool<TState> {
  constructor(readonly editor: Editor, initial: TState) { super(initial); }
  override readonly subTools: readonly ShowcaseTool[] = [];
  readonly viewport: Partial<ToolViewport> = {};
  hint(coarse: boolean): string | null { return null; }   // 화면 위 안내 한 줄
  targetMesh(): MeshHandle | null { return null; }        // 작업 중인 메시(볼륨 대신 표면을 보여 줄 대상)
}
```

앞의 네 값은 지금 `interaction-controller.ts`의 표에 있는 것을 도구 안으로 옮긴 것이다. `blocksHandles`는 단면과 CT 슬라이스 핸들이 직접 하던 "브러시가 켜져 있으면 무시" 검사(`use-section-drag.ts`, `use-slice-drag.ts`)를, `gizmoKeysLeave`는 `disarmForGizmoMode`를 대신한다. 값은 지금 동작과 같게 채운다. 예를 들어 브러시는 핸들을 막고 마스크는 막지 않는다. 화면에는 도구의 값 위에 하위 도구의 값을 덮은 결과가 적용된다. 지금 표의 `suppressesMeshClick`은 읽는 곳이 없어서 옮기지 않는다.

### 5.4 `ToolBox`

SDK에 두고 `BaseEditorCore`가 만든다(`tools: ToolManager`를 대신한다).

```ts
interface ToolBoxState<TToolId extends string = string> {
  readonly tool: TToolId | null;
  readonly subTool: string | null;
}

type ToolClass<T extends Tool> = abstract new (...args: never[]) => T;

// TMap: 도구 이름 → 그 도구의 하위 도구 이름들 (쇼케이스에서는 5.6절의 표에서 나온다)
class ToolBox<TMap extends object, TTool extends Tool = Tool> {
  getSnapshot: () => ToolBoxState<keyof TMap & string>;
  subscribe: (listener: () => void) => () => void;
  readonly activeTool: TTool | null;
  readonly activeSubTool: TTool | null;
  add(tool: TTool): void;
  get<T extends TTool>(type: ToolClass<T>): T | null;
  open<K extends keyof TMap & string>(tool: K, subTool?: TMap[K] | null): void;
  lastSubTool<K extends keyof TMap & string>(tool: K): TMap[K] | null;
  back(): boolean;
  close(): void;
}
```

**여는 규칙**

| 호출 | 결과 |
|---|---|
| `open("sculpt", "inflate")` | Sculpt를 열고 Inflate를 켠다 |
| `open("sculpt", null)` | Sculpt는 열려 있고 하위 도구는 꺼진다 |
| `open("sculpt")`, 닫혀 있을 때 | `initialSubTool(last)`이 정한 하위 도구로 연다 |
| `open("sculpt")`, 이미 열려 있을 때 | 하위 도구를 그대로 둔다 |
| 이미 그 상태인 것을 다시 `open` | 아무 일도 하지 않고 알림도 없다 |
| `back()` | 하위 도구가 켜져 있으면 끄고, 아니면 도구를 닫는다. 할 일이 없으면 `false` |
| `close()` | 도구를 닫는다. 켜져 있던 하위 도구를 `last`로 기억한다 |

없는 하위 도구나 다른 도구의 하위 도구를 적으면 컴파일되지 않는다. 취소와 닫기는 구분하지 않는다. 지금의 `cancelTool`은 테스트만 쓰므로 없앤다.

**전환 순서**. 한 번의 호출 안에서 끝나고, 알림은 마지막에 한 번만 보낸다.

1. 떠나는 하위 도구와 도구의 입력을 뗀다. 진행 중이던 스트로크는 이때 `onCaptureLost`로 끝나고 카메라 잠금도 풀린다. `PointerRouter`가 이미 이렇게 동작한다.
2. `signal`을 끊고 `onClose()`를 부른다. 하위 도구가 먼저, 도구가 나중이다.
3. `ToolBoxState`를 바꾼다.
4. 새 도구, 새 하위 도구 순서로 `onOpen(signal)`을 부르고 입력을 붙인다.
5. 구독자에게 알린다.

같은 도구 안에서 하위 도구만 바뀌면 도구의 `onOpen`과 `onClose`는 부르지 않고 도구의 `signal`도 끊지 않는다. 하위 도구끼리 바꾸면(Inflate → Grab) 도구의 공통 입력은 그대로 있고 하위 도구의 입력만 교체된다. 하위 도구를 켜거나 끄면(없음 ↔ Inflate) 공통 입력도 함께 붙거나 떨어진다.

**예외 상황**

- `onOpen`이 실패하면 입력을 떼고 아무것도 켜지지 않은 상태로 돌아간 뒤 오류를 다시 던진다.
- `onClose`가 실패해도 전환은 끝까지 가고, 그 뒤에 오류를 던진다.
- `onOpen`이나 `onClose` 안에서 다시 `open`/`close`를 부르면 오류를 던진다. 입력 처리 함수 안에서 부르는 것은 괜찮다. 한 번 찍고 끝나는 도구는 이 방법으로 스스로 꺼진다.
- 코드가 아직 도착하지 않은 도구를 열면 상태만 바뀐다. 도구가 `add`되는 순간 4번이 실행된다.
- 클래스가 없는 도구(패널만 있는 17개)도 같은 방법으로 열린다. 붙일 입력이 없을 뿐이다.
- Voxel 화면으로 바꿔도 켜진 도구는 그대로다. Voxel 화면은 `editor.pointer`를 쓰지 않아서 도구에 입력이 가지 않는다.
- 에디터가 없어질 때는 `close()`와 같은 순서로 정리한다.

### 5.5 입력이 전달되는 순서

```
하위 도구 → 도구 → 항상 있는 핸들(단면, CT 슬라이스) → 화면 기본(선택, 우클릭 메뉴, 호버, 카메라)
```

앞에서 `pass`하면 다음으로 넘어간다. 지금의 입력 자리 18개(도구 12, 핸들 3, 화면 3)는 7개(하위 도구, 도구, 핸들 2, 화면 3)로 줄어든다. 절단면(planeCut) 핸들은 `PlaneCutTool`의 입력이 된다.

- **하위 도구가 있는 도구의 공통 입력은 하위 도구가 켜져 있을 때만 붙는다.** Sculpt 패널만 열어 둔 상태에서는 화면이 평소처럼 동작한다. 하위 도구가 없는 도구(planeCut)의 입력은 도구가 열려 있는 동안 붙어 있다.
- **기즈모를 드래그하는 중이거나 두 손가락을 쓰는 동안에는** `ToolBox`가 모든 도구의 새 입력을 막는다. 이미 잡고 있는 드래그는 계속된다. 지금은 훅마다 따로 검사한다.

Sculpt에서는 이렇게 나뉜다.

| 입력 | 하위 도구 | `SculptTool` |
|---|---|---|
| 누르기, 드래그, 누르고 있기 | 처리한다 | |
| Alt+클릭 | `pass` | 대상 메시를 고정하거나 푼다 |
| Ctrl+휠 | `pass` | 크기를 바꾼다 |
| 누르지 않고 움직이기 | `pass` | 커서를 옮기고 대상 메시를 고른다 |
| 빈 곳을 누르기 | `pass` | `pass`해서 카메라가 돈다 |

Ctrl+휠은 브러시에서만 크기를 바꾼다. 마스크를 칠할 때는 지금처럼 카메라로 넘어간다.

누른 곳이 메시인지 빈 곳인지는 Worker의 광선 검사가 끝나야 안다. 그래서 지금처럼 일단 `pass`를 돌려주고, 메시에 맞았으면 그때 `ctx.claimCapture()`로 잡는다. 그 사이에 도구가 바뀌었으면 `claimCapture()`가 `false`를 돌려준다.

브러시 12개가 모두 다른 입력을 갖지는 않는다. Inflate를 포함한 11개는 스트로크 입력이 같고 찍는 연산만 다르다. 이 11개는 `DabBrushTool`의 입력을 물려받고 연산만 정한다. 누른 자리에서 움직인 거리로 동작하는 `GrabTool`과 칠하기를 하는 `MaskTool`은 입력까지 직접 정한다. 모양은 다음과 같다.

```ts
abstract class DabBrushTool<TState extends object> extends BrushTool<TState> {
  /** 한 번 찍을 때 엔진에 보낼 연산 */
  abstract dab(center: Vec3, share: number, tangent?: Vec3): RepairOp;
  override readonly input: ToolInput = {
    onPointer: (e, ctx) => { /* 누르면 스트로크 시작, 움직이면 계속. Alt면 "pass" */ },
    onCaptureLost: () => this.release(),
  };
}

class InflateTool extends DabBrushTool<{ strength: number }> {
  readonly id = "inflate";
  dab(center: Vec3, share: number): RepairOp {
    const base = this.sculpt.dabBase(center);          // 중심, 크기, 감쇠, 필터, 대칭: 모든 브러시가 같다
    const { methods } = this.sculpt.getSnapshot();     // 방식: Deflate와 함께 쓴다
    const { strength } = this.getSnapshot();           // 세기: Inflate만의 값
    return { op: "inflate", ...base, strength: strength * base.radius * share, method: methods.inflate };
  }
}

class SculptTool extends ShowcaseTool<SculptState> {
  readonly id = "sculpt";
  override readonly subTools = [new InflateTool(this), new GrabTool(this), /* … */ new MaskTool(this)];
  override readonly input: ToolInput = {
    onWheel: (e) => e.ctrlKey && this.brushOn && this.scaleRadius(e.deltaY < 0 ? 1.1 : 0.9),
    onPointer: (e) => (e.phase === "down" && e.altKey ? this.togglePin() : this.trackHover(e)),
  };
}
```

하위 도구를 필드에서 만들 때 부모에게서 읽을 수 있는 것은 `ShowcaseTool` 생성자가 넣은 `editor`뿐이다. `SculptTool`이 자기 생성자에서 넣는 값은 그 시점에 아직 비어 있다.

### 5.6 도구 목록 `TOOL_CATALOG`

도구 32개(지금의 29개와 Create, Text, Relief)를 한 표에 적는다. `editor-core/`에 두는 단순한 데이터라서 첫 화면 코드가 읽을 수 있다.

```ts
export const TOOL_CATALOG = {
  sculpt:     { title: "Sculpt Brushes", icon: "brush",    tab: "sculpt", subTools: ["inflate", /* … */ "mask"] },
  segmentCut: { title: "Segment & Cut",  icon: "scissors", tab: "edit",   subTools: ["line", "seeds"] },
  hollow:     { title: "Hollow Mesh",    icon: "shell",    tab: "print",  subTools: [] },
  create:     { title: "Create shape",   icon: "cube",     dialog: true,   subTools: [] },
  // …
} as const satisfies Record<string, ToolEntry>;
```

- 도구 이름, 하위 도구 이름, `openTool`의 타입이 모두 이 표에서 나온다.
- 도구 줄의 짧은 이름과 설명, 단순 모드 표시 여부, 도구를 열었을 때의 기본 안내 문구도 여기에 둔다. 화면의 안내 한 줄은 하위 도구의 `hint()`, 도구의 `hint()`, 이 표의 문구 순서로 먼저 있는 것을 쓴다. `ToolDrawer`의 `TOOL_META`, `MeshToolStrip`의 `CATEGORY_TOOLS`·`SIMPLE_TOOLS`·`resolveCategory`, `viewport-hint.ts`의 `TOOL_HINTS`가 없어진다.
- 탭에 `"print"`를 더한다. 지금 Print 탭이 잘못 나오는 이유는 이 값이 없어서 `"home"`으로 저장하기 때문이다.
- 패널 컴포넌트는 React라서 여기 넣지 않는다. `editors/mesh/`에 오른쪽 패널을 쓰는 29개를 모두 채워야 컴파일되는 표를 둔다.
- `dialog: true`인 셋(create, text, relief)은 오른쪽 패널 대신 지금처럼 떠 있는 대화상자로 보인다. 자기 도구가 켜져 있을 때만 보이고, 그동안 오른쪽 패널은 닫혀 있다.

`editor.openTool(tool, subTool?)`이 유일한 입구다. 메시 에디터로 바꾸고, 표에 적힌 탭을 고르고, 패널을 보이게 하고, `toolbox.open`을 부른다. 대화상자 도구는 탭과 패널 보임을 바꾸지 않는다. 지금처럼 부르는 쪽이 탭과 플래그를 따로 바꾸지 않는다. `editor.closeTool()`은 `toolbox.close()`를 부른다. `editor.toggleTool(tool)`은 지금 규칙대로 그 도구가 열려 있고 패널도 보이면 닫고, 아니면 연다. 대화상자 도구는 열려 있으면 닫는다.

패널 보임은 `EditorView`에, 켜진 도구는 `ToolBox`에 있으므로 `openTool`은 저장소 두 개를 바꾼다. 2026-12-23 문서는 이런 두 번 알림 때문에 중간 상태가 보일까 봐 한 번에 바꾸도록 정했다. React 19로 확인해 보니 직접 호출, Promise 뒤 호출, 클릭 처리기 안 호출에서 모두 한 번만 그렸고 중간 상태는 그려지지 않았다. 이 확인을 테스트로 남긴다.

### 5.7 입력이나 하위 도구가 있는 도구

| 도구 | 하위 도구 | 화면 입력 |
|---|---|---|
| sculpt | 브러시 12개, mask | 5.5절 |
| faceSelect | lasso, box, brush, crease, shell | 앞의 셋은 드래그, 뒤의 둘은 클릭 |
| deform | ffdCage, arapPin, arapHandle, kelvinletDrag, xpbdPin | 조절점이나 표면을 드래그하거나 클릭 |
| segmentCut | line, seeds | 클릭 |
| planeCut | 없음 | 3D 핸들 드래그 |
| drain | drainHole | 미리보기와 클릭 |
| stamp | placeStamp | 미리보기와 클릭 |
| placement | layFlat, alignPoints, alignFace, datum321 | 클릭 |
| align | landmarks | 클릭 |
| inspect | ruler, angle, query | 클릭 |
| inspectSection | section, clip | 없음. 핸들은 결과가 있는 동안 항상 있다 |
| inspectMetrology | sources, path | 클릭 |

나머지 17개는 패널만 있다. 클래스를 만들지 않고 표에만 적는다. repair와 collision이 `EditorTools`에 두던 값은 도구 밖에서도 읽으므로 문서와 뷰로 간다(5.8절).

**대화상자 도구** create, text, relief는 하위 도구도 화면 입력도 없지만 클래스를 만든다(`CreateTool`, `TextTool`, `ReliefTool`). 켜져 있는 동안 만들 모양을 3D 화면에 미리 보여 주기 때문이다. 지금 대화상자 저장소에 있는 값(고른 모양, 받은 파일, 미리보기)을 가지고, 열 때마다 새로 시작하는 것도 지금과 같다. 닫히면 `onClose`가 미리보기를 지운다. 서로를 닫던 코드 네 곳은 없어진다. `test-hook`의 `createDialog`, `textDialog`, `reliefDialog`는 같은 모양을 돌려주고, 도구 코드가 도착하기 전에는 닫힌 것으로 답한다.

**처음 켜지는 하위 도구**

- 기본: 처음에는 꺼진 채 열리고, 다시 열면 떠날 때 켜져 있던 것이 켜진다.
- segmentCut: 처음부터 `line`이 켜진다(지금과 같음).
- drain, stamp, placement: 항상 꺼진 채 열린다. 클릭 한 번이 메시나 배치를 바로 바꾸기 때문이다.

**떠날 때**: 각 도구의 `onClose`는 지금 Esc나 패널 닫기가 하는 정리를 그대로 한다. 예를 들어 planeCut은 미리보기를 지우고, align은 찍던 점을 남긴다.

### 5.8 `EditorTools`의 값 33개가 가는 곳

| 지금 | 새 자리 |
|---|---|
| `sculpt`(있음/없음, 종류), `maskPaint`, `inspectTool`, `segmentCut.armed`·`mode`, `wave6.*.activeTool`, `interactionClaims`, 그리고 `view.activeTool` | `ToolBoxState` |
| `sculpt`의 메시·크기·감쇠, `sculptMethods`, `sculptRemesh`, `sculptLiveRemesh`, `sculptDyntopo`, `sculptDyntopoMode`, `sculptDyntopoDetail`, `sculptFilter`, `sculptSymmetry`, `sculptPinToActive` | `SculptTool` |
| `sculpt.strength`, `sculptGrabPoisson` | 각 브러시 |
| `maskRadius` | `MaskTool` |
| `sculptMask`, `sculptMaskShown`, `sculptMaskNotice` | 문서. 조각, 변형, 면 선택이 함께 쓴다 |
| `wave6.select.selectedByMesh` | 문서. 돌출, 분할, 표면 정리 명령이 읽는다 |
| `wave6.select`의 나머지 | `FaceSelectTool` |
| `wave6.deform` | `DeformTool` |
| `wave6.printPrep` | `DrainTool`, `StampTool` |
| `segmentCut`의 나머지 | `SegmentCutTool` |
| `planeCutPreview` | 없앤다. 절단 축과 위치는 이미 명령의 상태(`commands.modeling.state`)에 있고, 지금은 패널의 effect 두 개가 둘을 맞춘다. `PlaneCutTool`과 패널이 명령의 상태를 함께 읽고 쓴다. 미리보기는 도구가 켜져 있고 메시가 선택되어 있을 때 보인다 |
| `inspectQuery` | `InspectTool` |
| `ruler`, `inspectSection`, `clipBox` | 문서. 메시 목록과 내보내기가 읽는다 |
| `activeColorbar` | 문서. 첫 화면의 색 막대가 읽는다 |
| `repairAnalysis` | 문서. 검사 보고서가 읽는다 |
| `collisionMode`, `wave6.collision` | 문서. 이미 있는 `collision`, `group` 옆. 씬 트리의 그룹 목록이 읽는다 |
| `repairOverlays`, `healerOverlays` | 뷰. 어떤 결함을 그릴지 고르는 표시 설정이다 |
| `volumeMpr` | 뷰. CT를 보는 방식이다 |
| `healerFocusRequest` | 없앤다. 카메라에 직접 요청한다 |
| `wave6.metrology`, `brushPick` | 없앤다. 앞의 것은 읽는 곳이, 뒤의 것은 켜는 곳이 없다 |

브러시의 크기, 감쇠, 세기는 지금 패널의 React 상태(`use-sculpt-toolbox.ts`)가 원본이고, `toolState.sculpt`에는 켜져 있는 동안만 복사본이 있다. 옮기는 것은 이 원본이다. 방식(`sculptMethods`)은 Inflate와 Deflate가 하나를 함께 쓰고 저장 파일에도 키 하나로 들어 있어서 `SculptTool`이 가진다.

지금 문서별로 따로 만들어 쓰는 `surface-paths.ts`, `align-state.ts`, `placement-picks.ts`의 저장소도 각각 `inspectMetrology`, `align`, `placement` 도구가 된다. 대화상자의 저장소 셋(`create-dialog-state.ts`, `text-dialog-state.ts`, `relief-dialog-state.ts`)은 `create`, `text`, `relief` 도구가 된다.

도구와 문서는 메시가 지워지면 그 메시를 가리키던 값을 스스로 비운다. 도구는 닫혀 있을 때도 그렇게 한다. 되돌리기는 이 값들을 지금도 복원하지 않고, 앞으로도 복원하지 않는다.

### 5.9 React가 하는 일

```tsx
function BrushGrid() {
  const editor = useEditor();
  const sculpt = useTool(SculptTool);
  const active = useStoreSlice(editor.toolbox, (s) => (s.tool === "sculpt" ? s.subTool : null));
  return sculpt.brushes.map((b) => (          // 브러시 12개. 이름표(label)는 각 브러시가 가진다
    <button key={b.id} aria-pressed={active === b.id}
      onClick={() => editor.openTool("sculpt", active === b.id ? null : b.id)}>
      {b.label}
    </button>
  ));
}
```

- 새로 만드는 훅은 `useTool(클래스)` 하나다. 값은 지금 있는 `useStoreSlice`로 읽는다. (만들면서 넷을 더했다. 여러 화면이 같은 것을 물어서다: `useSubTool(도구)`, `useToolViewport()`, `useToolHint(coarse)`, `useToolTarget()`.)
- 하위 도구 이름은 도구마다 겹칠 수 있다(`crease`는 Sculpt에도 면 선택에도 있다). 하위 도구를 확인할 때는 도구 이름도 함께 본다.
- 지금 패널의 effect가 하는 뒷정리(선택이 바뀌면 찍은 점 비우기, 조각할 메시가 없으면 브러시 끄기 등)는 도구가 `onOpen`에서 저장소를 구독해 직접 한다.
- 3D 레이어는 도구의 상태를 그리기만 한다. 브러시 커서처럼 자주 바뀌는 것은 도구가 레이어에 직접 알려 준다(제약 4).
- 첫 화면 코드는 도구 클래스를 모르는 채로 `editor.toolbox`에서 켜진 도구의 `viewport`, `hint()`, `targetMesh()`를 읽는다. 기즈모 숨김, 십자 커서, 안내 한 줄이 이것으로 결정된다.

### 5.10 필요할 때 불러오는 코드와 연결

- 도구 클래스는 `features/<영역>/tools/`에 두고 각 기능 묶음(chunk, `*-chunk.ts`)이 자기 도구 클래스 목록을 내보낸다.
- `app/ux/`의 `installFeatureTools(editor)`가 묶음이 도착할 때마다 도구를 만들어 `toolbox.add`한다. 에디터를 만든 직후, 화면을 그리기 전에 한 번 부른다. 그러면 묶음 안의 컴포넌트가 처음 그려질 때 도구가 이미 있다.
- 같은 함수가 도구의 설정값을 저장 파일에서 읽어 주고, 바뀌면 저장한다. 각 도구는 자기 키만 저장한다. 지금처럼 모든 값을 모아 통째로 저장하면 아직 도착하지 않은 도구의 값이 기본값으로 덮인다. `saveSettings`는 이미 일부 키만 받을 수 있다.
- 지금 첫 화면에 정적으로 들어 있는 것 중 도구 클래스를 쓰게 되는 부분은 각자의 묶음으로 옮긴다. `SculptToolbox` 패널, 우클릭 메뉴의 Sculpt 부분, `TransformPanel`의 배치 도우미, `PlaneCutPreviewLayer`, `SegmentCutLayer`, 마스크 추적 훅이 해당한다. 팔레트가 읽는 명령 목록(`PLACEMENT_COMMANDS`, `ALIGN_COMMANDS`)은 도구 클래스와 다른 파일에 둔다.
- 첫 화면이나 다른 기능이 "브러시가 켜져 있는지"만 알고 싶을 때는 클래스를 import하지 않고 `ToolBoxState`의 이름으로 확인한다.
- 값을 넣어서 여는 경우(팔레트의 텍스트 스탬프, 모양을 골라 여는 Create, 그림 파일을 끌어다 놓아 여는 Relief)는 묶음을 먼저 불러온 뒤 도구에 값을 넣고 연다. (만든 것은 순서가 반대다. `openToolWith`가 도구를 먼저 열고, 묶음이 도착하면 값을 넘긴다. 누르자마자 패널이 열리고, 그 사이에 다른 도구를 열면 값을 버린다.)
- "Reset settings"는 저장 파일도 기본값으로 쓴다. 그러지 않으면 나중에 도착한 도구가 옛 값을 읽는다.

도구 파일은 React, R3F, DOM을 쓰지 않는다. three는 계산용 클래스(`Vector3`, `Matrix4`, `Quaternion`, `Ray`, `Plane` 등)만 쓴다. 경계 테스트로 지킨다.

### 5.11 새 브러시나 도구를 추가할 때

- 브러시: 클래스 하나를 만들고 `SculptTool.subTools`와 표의 `subTools`에 이름을 넣는다. 둘이 다르면 테스트가 실패한다.
- 도구: 표에 한 줄, 도구 클래스 하나(입력이나 설정이 있을 때만), 패널 하나.

다른 도구를 끄는 코드는 어디에도 쓰지 않는다.

---

## 6. 달라지는 것

### 쓰는 사람이 보게 될 변화

| 상황 | 지금 | 앞으로 |
|---|---|---|
| 다른 도구나 다른 분류 탭을 연다 | 브러시가 계속 켜져 있다 | 브러시가 꺼진다 |
| 패널을 X로 닫는다 | 브러시가 계속 켜져 있다 | 꺼진다. 다시 열면 떠날 때의 브러시와 크기, 세기가 돌아온다 |
| 상태바의 Right 버튼으로 패널만 숨긴다 | 브러시가 계속 켜져 있다 | 같다. 넓은 화면에서 계속 조각할 수 있다 |
| 도구를 닫은 뒤의 단면, 자, 색 지도, 선택한 면, 충돌 표시 | 남는다 | 같다 |
| 마스크를 칠해 두고 브러시를 끈다 | 마스크는 남고 색만 안 보인다 | 같다. X로 닫아도 브러시가 꺼지므로 색이 안 보이고, 브러시를 켜면 다시 보인다 |
| Voxel 화면에 다녀온다 | 브러시가 그대로 켜져 있다 | 같다 |
| 켜진 브러시 카드를 다시 누른다 | 브러시만 꺼진다 | 같다 |
| 팔레트에서 도구 명령을 실행한다 | 탭만 바뀌는 명령이 있다 | 패널이 열린다 |
| 자를 켠 채 Esc | 패널이 닫히고 자는 켜져 있다 | 자가 꺼진다. 한 번 더 누르면 패널이 닫힌다 |
| Create, Text, Relief 대화상자를 연다 | 켜진 브러시와 열린 패널이 그대로 있다 | 브러시가 꺼지고 패널이 닫힌다. 켜진 도구는 하나다 |
| 대화상자를 연 채 3D 화면에서 Esc | 선택이 풀리고 대화상자는 남는다 | 대화상자가 닫힌다 |
| Stamp 패널에서 "Text…"를 누른다 | 대화상자가 뜨고 Stamp 패널도 남는다 | Stamp 패널이 닫힌다. 적어 둔 글자와 설정은 남는다 |
| Transform 패널에서 Lay Flat을 누른다 | 제목이 Transform으로 남는다 | 제목이 Placement & Datum으로 바뀐다. 내용은 같다 |
| 브러시를 처음 켤 때의 크기 | 패널에서는 메시 반지름의 1/4, 퀵바와 팔레트에서는 0.15배 | 어디서 켜도 1/4 |

T/R/S 키는 지금처럼 면 선택, 변형, 드레인, 스탬프만 끈다. 기즈모 버튼(퀵바, 화면 위 도구 모음, 우클릭 메뉴)은 기즈모를 가리는 하위 도구를 끈다. 지금은 버튼마다 끄는 목록이 달라서, 예를 들어 배치 찍기 중에 이동 버튼을 눌러도 기즈모가 나타나지 않는 경우가 있다. 자나 단면처럼 기즈모를 가리지 않는 것은 그대로 둔다.

### 앞선 문서의 결정 중 바뀌는 것

| 앞선 결정 | 바뀌는 점 | 이유 |
|---|---|---|
| 도구 상태는 `toolState` 저장소 하나에 둔다 (12-18, 12-21) | 각 도구가 자기 상태를 가진다 | 이번 요청 |
| 스트로크 코드는 옮기지 않는다 (12-18, 12-20) | 도구 안으로 옮긴다. 계산은 바꾸지 않는다 | 입력을 도구가 직접 정하려면 필요하다 |
| 찍기 상태는 별도 저장소에 둔다 (12-18) | 해당 도구가 가진다 | 도구가 이미 저장소라서 따로 둘 이유가 없다 |

그대로 지키는 것: 패널을 닫았다 열어도 브러시, 표시, 설정이 유지된다(12-18). 다만 닫혀 있는 동안에는 입력을 받지 않는다. 저장소를 하나로 합치지 않는다. 되돌리기는 하나다. `AppState`를 되살리지 않는다. `CommandBus`를 유지한다. 도구별 적용/취소를 만들지 않는다.

---

## 7. 진행 순서

단계마다 PR 하나로 합칠 수 있고, 그 상태로 배포해도 된다. 눈에 보이는 변화는 1단계에 모이고, 2단계부터는 코드의 자리만 옮긴다. 편집 설계의 네 단계가 모두 합쳐진 뒤에 시작한다. 그때 도구의 입력 코드는 이미 `editor.edits`를 쓰고, `stroking` 같은 옛 표시는 없어져 있다.

**1단계. 켜짐을 한곳으로**
- 먼저 겹치는 이름을 비운다. 브러시 이름의 유니언 타입 `SculptTool`은 `BrushId`로, 패널 `SculptToolbox`는 `SculptPanel`로 바꾼다. `SculptTool`은 이 단계에서 만드는 도구 클래스의 이름이 된다.
- SDK에 `ExternalStore`, `Tool`, `ToolBox`를 넣고 `ToolManager`를 뺀다. 쇼케이스에 `ShowcaseTool`, `TOOL_CATALOG`, `installFeatureTools`를 만든다.
- 5.7절의 도구 12개와 대화상자 도구 3개를 얇은 클래스로 만든다. 하위 도구, `viewport`, `hint`를 정하고, 켜지고 꺼질 때 옛 플래그를 대신 적는다. 옛 입력 훅은 그 플래그를 읽으며 그대로 돈다.
- 플래그를 직접 켜고 끄던 곳을 모두 `editor.openTool(...)`로 바꾼다. 켜고 끄는 일은 도구만 하고, 다른 코드는 플래그를 읽기만 한다. 켜진 도구의 값만 바꾸는 호출(FFD 칸 수, 절단 위치 등)은 그 도구를 옮길 때까지 남는다. 도구 밖에서 켜고 끄면 실패하는 테스트를 넣는다.
- 브러시의 크기, 감쇠, 세기는 이 단계에서 `SculptTool`과 각 브러시로 옮긴다. 지금은 패널이 닫히면 사라지는 값이라서, 옮기지 않으면 X로 닫았다 열었을 때 크기와 세기가 돌아오지 않는다. 첫 크기도 이때 통일한다.
- `use-workspace-auto-switch.ts`에서 브러시나 검사 도구가 켜지면 탭과 패널을 바꾸던 부분은 `openTool`이 대신하므로 없앤다.
- 쓰이지 않는 `brushPick`과 `shell/ux/use-sculpt-inspector.ts`를 지운다. 이 파일의 `dyntopoDetailLabel`은 `test/shell-ux.test.ts`만 쓰므로 그 테스트도 함께 지운다.
- 끝: 1절의 다섯 가지가 고쳐지고 6절의 변화가 브라우저 검사로 확인된다.

**편집 설계의 2단계 전에 할 별도 PR**: `main`에서는 삼각형 100만 개 메시의 스트로크가 최대 약 950ms씩 뭉쳐서 반영된다. 편집 설계의 2단계와 이 설계의 2단계에서 브러시 감이 같은지 판단해야 하는데, 이것이 남아 있으면 어려워서 먼저 고친다.
- 원인은 이 설계와 관계없다. `packages/fast-mesh-wasm/src/worker/engine.ts`의 `#inSteps`가 되돌리기 단계가 열려 있으면(`#stepDepth === 0`이 아니면) 연산을 하나씩 나눠 처리하지 않는다. 스트로크는 항상 단계를 열어 두므로 늘 여기에 걸린다.
- 그 조건만 지우면 안 된다. 연산이 실패했을 때 `#repairInSteps`가 `cancelStep()`을 불러서, 열려 있는 스트로크 전체가 취소될 수 있다. 실패해도 그때까지 칠한 것이 남는지를 테스트로 확인한다.
- 끝: 삼각형 100만 개 메시에서 약 2초 드래그에 400번 이상 찍히고, 가장 긴 뭉침이 100ms를 넘지 않는다. 지금은 96~126번에 최대 약 950ms이고, 조건을 뺀 실험 빌드는 426~428번에 최대 51ms였다.
- 연산 기록과 속도 기준은 이 PR이 합쳐진 뒤에 잰다.

**2단계. Sculpt**
- `use-sculpt-stroke.ts`(986줄), `use-mask-paint.ts`(352줄), `use-sculpt-toolbox.ts`(355줄)에 남은 상태와 입력을 `SculptTool`과 하위 도구 13개로 옮긴다.
- 끝: 8절의 "같은 입력, 같은 연산" 검사를 통과하고, **직접 써 보고 감이 같다고 확인받는다.** 그 전에는 3단계를 시작하지 않는다.

**3단계. 면 선택과 변형**: `FaceSelectTool`, `DeformTool`.

**4단계. 나머지**: segmentCut, planeCut, drain, stamp, placement, align, inspect, inspectSection, inspectMetrology, create, text, relief. 수리와 충돌의 값, CT의 `volumeMpr`도 이때 문서와 뷰로 옮긴다.

각 단계는 자기 도구가 쓰는 공유 값도 문서나 뷰로 함께 옮긴다.

**5단계. 정리**
- `EditorTools`, `interaction-controller.ts`, 도구용 입력 자리, 옛 플래그를 적던 코드를 지운다. `wave6`라는 이름도 없앤다.
- 문서를 새 구조에 맞춘다: `docs/editor-reference.html`, `docs/command-editor-architecture-uml.html`, `docs/editor-architecture-dependency-audit.html`, 그리고 그때 합쳐져 있다면 `docs/editor-architecture-guide.html`(지금은 `docs/editor-architecture-guide` 브랜치에 있다). 그때까지 이 문서들은 이전 구조를 설명한다. 그 사실은 편집 설계의 1단계에서 맨 위에 한 줄 적어 둔다.

---

## 8. 검증

**단위 테스트 (SDK)**: 전환 순서와 알림 횟수, 하위 도구만 바꿀 때 도구 입력이 유지되는지, `back()` 순서, 마지막 하위 도구 기억, 도구가 나중에 도착하는 경우, `onOpen`/`onClose` 실패, 전환 중 다시 부르기, 스트로크 도중 전환.

**단위 테스트 (쇼케이스)**
- 도구 32개와 하위 도구 전체에서 임의의 A를 켠 뒤 B를 열면 붙어 있는 입력은 B의 것뿐이다.
- 표의 하위 도구 이름과 도구 클래스가 실제로 가진 하위 도구가 같다.
- 켜져 있는 동안의 `viewport` 값이 지금과 같다. 앞의 네 값은 `interaction-controller.ts`의 표와 비교하고, `blocksHandles`와 `gizmoKeysLeave`는 지금 동작을 적은 기대값과 비교한다.
- `openTool`에서 React가 한 번만 그린다.

**같은 입력, 같은 연산 (2단계)**: 편집 설계의 2단계에서 저장한 연산 목록을 다시 쓴다. 코드를 옮긴 뒤에도 같은 움직임에서 같은 목록이 나와야 한다.

**브라우저 검사**: `scripts/showcase-check.mjs`에 1절의 다섯 가지와 6절의 Esc, 패널 숨기기, 다시 열기, Voxel 화면 다녀오기를 더한다. 기존 검사(`showcase-check`, `showcase-touch-check`, `showcase-mask-check`, `showcase-pages-check`, `browser-check`)는 바뀐 동작에 기대는 줄 말고는 고치지 않고 통과해야 한다.

**속도**: 삼각형 100만 개 메시에서 같은 드래그를 했을 때 찍힌 횟수와 가장 긴 멈춤이 단계 전보다 나빠지지 않아야 한다. 같은 컴퓨터에서 다른 작업 없이 잰다.

**첫 화면**: 첫 화면 묶음의 크기가 단계 전보다 커지지 않는다. `test/lazy-chunk.test.ts`의 금지 목록에 도구 파일을 더한다.

---

## 9. 제가 정한 것

요청에 없어서 제가 정했다. 다르게 하고 싶은 것이 있으면 바꾼다.

1. `EditorState`는 세 저장소를 묶는 이름이고, 하나로 합치지 않는다.
2. X로 닫으면 도구가 꺼진다. 상태바의 Right 버튼으로 패널만 숨기면 켜져 있다.
3. 닫거나 바꿔도 화면의 결과(단면, 자, 색 지도, 선택한 면)는 남는다. 마스크도 지워지지 않지만, 색은 지금처럼 브러시나 마스크 칠하기가 켜져 있을 때만 보인다.
4. 다시 열면 마지막 하위 도구가 켜진다. 클릭 한 번으로 메시나 배치가 바뀌는 드레인, 스탬프, 배치는 꺼진 채 열린다.
5. 하위 도구는 한 단계만 둔다.
6. 11개 브러시는 스트로크 입력을 함께 쓴다. Grab과 Mask만 따로 정한다.
7. `ToolBox`와 `Tool`은 SDK에, 기즈모나 커서처럼 이 화면에만 있는 것은 쇼케이스의 `ShowcaseTool`에 둔다.
8. 패널 입력칸의 임시 값은 React에 남긴다.
9. 첫 브러시 크기는 메시 반지름의 1/4로 통일한다.
10. HTML 문서는 5단계에서 한 번에 고친다.
11. 큰 메시에서 스트로크가 뭉치는 문제를 편집 설계의 2단계 전에 별도 PR로 고친다.
12. Create, Text, Relief도 켜진 도구 하나에 들어간다. 그래서 열면 브러시가 꺼지고 오른쪽 패널이 닫힌다.

## 10. 만드는 사람에게 맡기는 것

- `tools/` 안의 파일 나누기와 비공개 함수 이름.
- 1단계에서 옛 플래그를 대신 적는 코드의 모양. 5단계에 모두 없어진다.
- 카메라 정보를 도구에 주는 방법. Grab, segmentCut, 면 선택이 필요로 한다. 카메라 위치, 방향, 투영을 숫자로 돌려주는 읽기 함수를 `editor.scene.camera`에 더하는 방법을 권한다.
- 화면에 그려진 핸들을 찍었는지 판정하는 방법(변형의 조절점, 절단면). 3D 레이어가 판정 함수를 도구에 넘겨주는 방법을 권한다.
- 두 손가락 상태를 `ToolBox`에 알려 주는 방법.
