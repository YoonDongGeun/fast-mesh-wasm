# 편집(Edit) 설계: 문서를 바꾸는 일은 한 곳에서 열고 닫는다

- **작성일**: 2026-12-24
- **기준 커밋**: `main` `7da0bf8` (#313)
- **상태**: 승인됨 (2026-12-24)
- **뒤에 더한 것**: 잠긴 메시는 어느 편집으로도 바뀌지 않는다 (2026-12-25, 6.2절의 `changes`)
- **함께 읽을 문서**: `2026-12-24-toolbox-design.md`. 켜진 도구와 입력을 다룬다. 이 문서의 내용을 먼저 만들고, 그다음 ToolBox를 만든다.

파일 경로는 따로 적지 않으면 `examples/showcase/src/` 기준이다. "SDK"는 `packages/fast-mesh-wasm/src/editor/`(`fast-mesh-wasm/editor`)를 말한다.

---

## 1. 왜 하는가

### 요청

1. 에디터 구조를 평가하고 책임을 더 깔끔하게 나눈다. 공유한 Gemini 대화를 참고한다.
2. "파트를 떼어 실시간 거리 색을 보며 옮기고, 확정하거나 취소한다" 같은 기능은 넣지 않는다. 하지만 그런 기능이 와도 들어갈 자리가 분명할 만큼 개념이 확실해야 한다.

### 지금 빠진 개념

문서, 뷰, 도구, 명령은 있는데 **진행 중인 변경**을 맡는 개념이 없다. 그래서 되돌리기 단계를 `CommandRunner`와 그 밖의 13곳이 각자 열고 닫는다. 단계를 열지 않고 엔진을 바로 불러서 History 줄이 아예 없는 곳도 19곳이다. History 줄도 세 가지 방법(확정 알림, 이름 예약, 직접 넣기)으로 만든다.

그 결과 엔진의 되돌리기와 History 화면이 어긋난다.

| 하는 일 | 엔진의 되돌리기 단계 | History 줄 |
|---|---|---|
| 기즈모로 메시를 옮긴다 | 1 | 0 |
| Kelvinlet으로 변형한다 | 1 | 0 |
| Select 패널에서 면을 지운다 | 1 | 0 (같은 일을 화면 위 막대에서 하면 1) |
| Hollow를 하고 Drain Hole을 뚫는다 | 2 | 0 |
| 점군에서 면이나 볼록 껍질을 만든다 | 1 | 0 |
| 씨앗 분할을 하면서 원본을 지운다 | 1 | 2 |
| 도구 줄의 빠른 수리가 실패한다 | 0 | 1 |
| 회전 숫자 칸을 한 번 문지른다(30번 움직임) | 30 | 30 |
| 이름을 바꾸고 바로 실행 취소한다 | 0 (되돌려졌다) | 1이 적용된 것으로 보인다 |
| 절단 1번, 변형 2번을 한 뒤 History의 처음으로 간다 | 2개가 아직 적용되어 있다 | 0으로 보인다 |

변경이 서로 섞이거나 반쯤 남기도 한다.

| 하는 일 | 결과 |
|---|---|
| 스트로크 도중에 다른 메시를 지운다 | 둘이 한 단계로 묶이고, 이름은 "Remove Mesh"만 남는다 |
| 명령이 도는 동안 브러시를 누른다 | 스트로크가 그 명령의 단계에 섞인다 |
| 삼각형 100만 개 메시에서 스트로크 직후 바로 다시 누른다 | 두 스트로크가 실행 취소 한 번으로 묶인다 |
| 씨앗 분할이 세 번째 조각에서 실패한다 | 만들다 만 조각이 남은 채 확정된다 |
| 저장한 프로젝트를 열고 실행 취소한다 | 메시가 저장된 자리에서 벗어난다. History에는 앞 장면의 줄도 남아 있다 |

**확인한 방법**: 앱이 부르는 함수를 실제 WASM 엔진(Worker)에 연결해 Node에서 돌리고 셌다. 화면을 직접 클릭해서 본 것은 아니다.

---

## 2. 목표, 하지 않는 것, 피할 것

### 목표

1. 되돌릴 수 있는 변경은 모두 `editor.edits`를 거친다. 단계를 열고 닫는 코드는 한 파일에만 있다.
2. 확정한 편집 하나가 되돌리기 한 단계이고 History 한 줄이다.
3. 취소하거나 실패하면 메시, 이름, 그룹이 시작 전으로 돌아간다.
4. 새 기능의 자리가 바로 정해진다. 입력은 도구, 변경은 편집, 버튼과 단축키로 부르는 동작은 명령이다.
5. 1절의 두 표에 있는 문제가 모두 고쳐진다.

### 하지 않는 것

- 떼어서 옮기는 기능, 도구별 확정·취소 버튼, Esc로 스트로크를 취소하는 동작 같은 새 기능을 넣지 않는다.
- 되돌리기 목록은 엔진의 하나뿐이다. 두 번째 목록을 만들지 않는다.
- 엔진(Rust)과 Worker가 주고받는 형식을 바꾸지 않는다.
- 지금 되돌리기에 들어가지 않는 것(선택, 보임, 마스크, 자, 단면 등)을 새로 넣지 않는다.
- 브러시 계산과 점을 찍는 간격을 바꾸지 않는다.
- Gemini 대화의 나머지 제안(장면을 셋으로 나누기, 에디터 전체를 wgpu로 옮기기, SharedArrayBuffer 이중 버퍼)은 다루지 않는다. 1절의 문제와 관계없다.

### 피할 것 (이렇게 되면 실패)

- 편집을 거치지 않고 문서를 바꾸는 길이 남는다.
- 닫히지 않은 편집이 남아서 에디터가 더는 반응하지 않는다.
- 앞 스트로크가 반영되는 동안 누른 입력이 사라진다.
- 브러시 감이 달라진다.
- History를 손으로 맞추는 코드가 다시 생긴다.

---

## 3. 제약

1. **SDK 순수성**: `fast-mesh-wasm/editor`는 React, DOM, three, wasm 연결 코드를 import하지 않는다.
2. **공개 API**: 배포된 npm API는 깨지 않는다. `fast-mesh-wasm/editor`는 아직 배포된 적이 없어서(npm `0.8.0`에 이 진입점이 없다) `CommandRunner`, `PointerRouter`는 바꿔도 된다. `SceneStore`의 `beginStep`/`endStep`/`cancelStep`과 `attachTransformControls`는 배포되어 있으므로 그대로 둔다.
3. **쇼케이스 층 규칙**: `test/architecture-boundaries.test.ts`가 지키는 것을 따른다. `editor.ts`는 140줄 이하, `editor-core/commands/`의 파일은 250줄 이하다.
4. **저장 형식과 화면 요소 이름**: 설정·프로젝트 파일, `data-*` 속성, `test-hook`이 돌려주는 모양은 그대로 둔다. `test-hook`에 함수를 더하는 것은 괜찮다.
5. **큰 메시**: 삼각형 100만 개에서는 스트로크가 끝난 뒤 반영까지 0.7~3.2초가 걸렸다. 이 시간에 들어오는 입력을 잃지 않아야 한다.

---

## 4. 검토한 방법

| 방법 | 좋은 점 | 나쁜 점 | 결정 |
|---|---|---|---|
| **A. 편집을 독립된 개념으로 둔다.** 도구와 명령이 모두 `editor.edits.begin()`으로 연다 | 누가 바꾸든 길이 하나다. History가 어긋날 수 없다 | 개념이 하나 늘고, 지금 흩어진 곳을 모두 옮겨야 한다 | **선택됨** |
| B. 도구가 변경을 가진다. Gemini 대화의 그림이다 | 도구만 보면 이해하기 쉽다 | 도구 없이 바꾸는 일(씬 트리, 우클릭 메뉴, 기즈모, 단축키)에 두 번째 길이 필요하다. 지금 문제가 바로 이것이다 | 제외 |
| C. 모든 변경을 미리보기가 있는 명령으로 만든다 | 개념이 늘지 않는다 | 조각은 지나온 길에 따라 결과가 달라서 "값을 정하고 실행"하는 모양에 맞지 않는다 | 제외 |

---

## 5. 개념

### 5.1 맡는 일

| 개념 | 맡는 일 | 수명 |
|---|---|---|
| 문서 | 메시, 이름, 색, 그룹, 선택 | 장면이 있는 동안 |
| 뷰 | 카메라, 테마, 패널 보임 | 앱이 켜져 있는 동안 |
| 도구 | 입력 해석, 설정값, 안내 그림 | 켜져 있는 동안. 설정값은 남는다 |
| **편집** | 변경 하나의 시작, 미리보기, 확정, 취소 | 시작부터 확정이나 취소까지 |
| 명령 | 버튼, 단축키, 메뉴가 부르는 동작 | 부른 순간. 문서를 바꾸면 편집을 열고 바로 끝낸다 |

엔진은 계산하고 되돌리기를 저장한다. Viewport는 그리기만 한다. React는 상태를 읽고 함수를 부르기만 한다.

### 5.2 규칙

1. **되돌릴 수 있는 변경은 모두 편집을 거친다.** 메시의 모양, 추가와 삭제, 배치, 이름, 잠금, 색, 음영 설정, 그룹, 폴리라인이 해당한다. 선택, 보임과 투명도, 그룹 색 켜기, 마스크, 선택한 면, 자, 단면, 색 지도, 충돌 설정, 도구의 설정값은 지금처럼 되돌리기에 넣지 않으므로 해당하지 않는다.
2. **편집은 한 번에 하나만 열린다.** 앞 편집이 반영 중이면 다음 편집은 기다린다.
3. **확정하면 되돌리기 한 단계와 History 한 줄이 함께 생긴다.** 취소하거나 실패하면 시작 상태로 돌아가고 기록이 없다. 아무것도 바꾸지 않은 편집도 기록이 없다.
4. **임시로 만든 것은 주인과 함께 사라진다.** 문서를 바꾸기 전의 안내 그림(절단면 등)은 도구 것이다. 바꾸기 시작한 뒤의 상태(숨긴 원본, 임시 조각)는 편집 것이다.
5. **중간에 끊기면 확정할지 취소할지는 도구가 정한다.** 조각은 지금처럼 칠한 만큼 확정한다.

### 5.3 용어

| 이 문서 | Gemini 대화 | 뜻 |
|---|---|---|
| 편집(Edit) | Transaction | 시작해서 확정하거나 취소하는 변경 하나 |
| 되돌리기 단계 | Command | 확정한 편집이 엔진에 남긴 기록 |
| 명령(Command) | 없음 | 버튼, 단축키, 팔레트가 부르는 동작. 지금 코드의 뜻 그대로 쓴다 |

### 5.4 넣지 않을 기능으로 해 본 시험

파트를 떼어 거리 색을 보며 옮기는 기능을 이 개념에 대 보면 다음과 같다. **만들지 않는다.** 개념에 빈 곳이 있는지 확인하는 용도다.

| 장면 | 맡는 개념 |
|---|---|
| 뗄 곳을 고르고 끌어서 옮긴다 | 도구의 입력 |
| 자를 자리를 선으로 보여 준다 | 도구의 안내 그림 |
| 떼기 시작한다. 원본을 숨기고 임시 조각을 만든다 | 편집이 열리고, 둘 다 편집 것이 된다 |
| 옮기는 동안 거리 색이 바뀐다 | 편집의 상태를 Viewport가 그린다 |
| 확정한다 | `edit.commit()`. 결과 메시가 문서에 들어가고 History에 한 줄이 생긴다 |
| 취소하거나 도구를 떠난다 | `edit.cancel()`. 임시 조각이 사라지고 원본이 다시 보인다 |
| 그 사이에 Delete나 Ctrl+Z를 누른다 | 편집이 열려 있으므로 무시된다 |

새 개념이 필요하지 않다.

---

## 6. 설계

### 6.1 전체 그림

```
포인터 ──────────→ 도구 ─┐
버튼·단축키·메뉴 → 명령 ─┼→ editor.edits.begin() → 편집 ─┬ commit → 되돌리기 1단계 + History 1줄
기즈모·숫자 칸 ──────────┘                               └ cancel → 시작 상태

Editor
├─ edits: Edits            단계를 열고 닫는 유일한 곳 (새로 만든다)
├─ runner: CommandRunner   명령 실행: 바쁨 표시, 중단 신호, 오류 알림. 편집은 edits로 연다
├─ commands                명령의 이름과 하는 일은 지금 그대로
└─ store: SceneStore       엔진과 되돌리기 목록. 지금 그대로
```

끌어서 바꾸는 것(스트로크, 기즈모, 조절점)은 `edits.begin`을, 한 번에 끝나는 것(버튼, 클릭 한 번)은 `runner.run`이나 `runner.runSync`를 부른다. 엔진을 부르는 함수(`engine/ops/`, 각 기능의 실행 함수)는 단계를 열지 않는다. 부르는 쪽이 이미 편집을 열고 있다.

### 6.2 `Edits`와 `Edit`

SDK에 새 파일로 두고 `BaseEditorCore`가 만든다.

```ts
interface EditOptions {
  readonly label: string;          // History에 보일 이름
  readonly detail?: string;        // 덧붙일 말. 대개 메시 이름
  readonly changes?: readonly MeshHandle[]; // 모양이나 자리를 바꾸거나 지울 메시
  readonly signal?: AbortSignal;   // 끊겼을 때 아직 commit하지 않았으면 취소한다
}

interface Edit {
  readonly label: string;
  /** 이미 열렸으면 null. 앞 편집을 기다리는 중이면, 열리거나 취소될 때 끝나는 약속. */
  readonly ready: Promise<void> | null;
  /** 취소되면 끊긴다. 비동기 결과를 받은 쪽이 확인한다. */
  readonly signal: AbortSignal;
  /** 엔진 밖의 값(이름, 그룹, 폴리라인)을 되돌리는 방법을 적는다. */
  recordEntry(entry: HistoryEntry): void;
  /** 확정이든 취소든, 끝날 때 한 번 부른다. */
  onEnd(run: (outcome: "committed" | "cancelled") => void): void;
  /** 확정한다. after가 있으면 그것이 끝난 뒤에 확정하고, after가 실패하면 취소한다. */
  commit(after?: Promise<unknown>): Promise<void>;
  cancel(): void;
}

class Edits {
  /** 열려 있거나 기다리는 편집. 없으면 null. */
  readonly current: Edit | null;
  /** 지금 begin하면 바로 열리지 않고 기다려야 하는지. */
  readonly pending: boolean;
  /** 지금 시작할 수 없으면 null. */
  begin(options: EditOptions): Edit | null;
  /** 남은 일이 모두 끝나면 부른다. 편집이 열려 있으면 부르지 않고 false를 돌려준다. */
  whenIdle(run: () => void): boolean;
}
```

- `commit()`이 돌려주는 약속은 History 줄까지 생기면 끝난다. 실패하지 않는다. 오류를 사용자에게 알리는 일은 부른 쪽이 `after`에서 한다.
- 이미 끝난 편집에 `commit()`이나 `cancel()`을 다시 부르면 아무 일도 없다. `commit()`한 뒤에는 취소할 수 없다. 에디터가 없어지거나 엔진이 단계를 버린 경우만 예외다.
- 이름은 시작할 때 정한다. 씨앗 분할의 조각 수처럼 이름에 들어가는 값은 열기 전에 센다.
- 도구와 화면은 `signal`을 꼭 넘긴다. 도구를 떠나거나 화면이 사라졌는데 편집이 열린 채 남는 일을 막는 안전장치다. 지금의 훅은 effect를 정리할 때 끊는 `signal`을, ToolBox로 옮긴 뒤의 도구는 `onOpen`에서 받은 `signal`을 넘긴다. 정리할 때는 먼저 6.7절대로 끝내고, 그다음 `signal`을 끊는다.
- 잠긴 메시는 편집이 열릴 때 한 곳에서 지킨다. 에디터는 `changes`에 잠긴 메시가 있으면 그 편집을 열지 않고(`mayEdit`) 까닭을 알린다. 그때 `begin`은 `null`을 돌려주고, 기다리던 편집은 차례가 왔을 때 취소된다. 도구와 명령은 잠겼는지 따로 확인하지 않는다.
- 상태를 구독하는 기능은 넣지 않는다. 지금 필요한 화면이 없다.

사용 예:

```ts
// 스트로크: 메시를 잡은 순간
const edit = editor.edits.begin({ label: "Sculpt · Inflate (Vertex)", detail: item.name, signal });
if (edit === null) return;                            // 명령이 도는 중이다. 시작하지 않는다
if (edit.ready !== null) stroke.pass(() => edit.ready); // 앞 스트로크가 끝날 때까지 점을 모아 둔다
// 손을 떼면
stroke.end();
void edit.commit(stroke.done);
```

### 6.3 편집의 일생과 동시에 들어온 요청

```
begin → (기다림) → 열림 ─┬ commit(after) → 반영 중 → 끝: 확정
                         └ cancel ────────────────→ 끝: 취소
```

- **기다림**: 앞 편집이 반영 중일 때 시작하면 거친다. 이때는 엔진에 아무것도 보내지 않는다. 준비 연산(`captureRestSizes` 등)도 마찬가지다.
- **열림**: 버튼을 누르고 있거나 명령이 도는 동안이다.
- **반영 중**: `commit`을 불렀지만 보낸 일이 Worker에 남아 있어서 엔진 단계가 아직 열려 있다.
- **끝**: 엔진 단계를 닫았다. Worker의 답은 조금 뒤에 온다(쉬는 Worker에서 약 2ms).

**다음 편집은 앞에서 한 일이 장면에 모두 보일 때 열린다.** Worker의 답이 오기 전에 장면에 물으면 앞의 일을 하기 전 값이 나오기 때문이다. 배치, 모양, 추가, 취소, 실행 취소, 다시 실행의 답을 기다린다(`SceneStore.changePending`). 드래그와 삭제, 이름이나 색처럼 앱에만 있는 값은 바로 보이므로 기다리지 않는다. `whenIdle`은 확정의 답까지 기다린다. 그래야 History를 맞춘 뒤에 되돌린다. (처음 설계에서는 새 편집이 아무 답도 기다리지 않았다. 그러면 실행 취소 바로 뒤나 빠르게 두 번 옮길 때 앞의 결과를 옛 값으로 덮어서 고쳤다.)

**기다렸다가 도는 명령은 바꿀 값을 실행 본문 안에서 읽는다.** 누를 때는 무엇을 바꿀지(어느 메시, 어느 폴리라인)만 정한다. 기즈모와 Transform 숫자도 같다. 열릴 때 메시가 있는 자리에서, 손이 움직인 만큼 바꾼다.

기다리는 편집에 `commit`을 부르면(짧게 찍고 뗀 경우) 앞 편집 뒤에 이어서 반영된다. 그때부터는 반영 중으로 보므로 새 편집을 또 시작할 수 있다.

| 들어온 요청 | 편집이 없다 | 열려 있거나 기다리는 편집이 있다 | 앞에서 한 일이 아직 다 보이지 않는다 |
|---|---|---|---|
| `begin` | 바로 열린다 | `null` | 기다리는 편집을 돌려준다 |
| `runner.run` | 바로 돈다 | 무시한다 | 바쁨으로 표시하고, 앞 편집이 끝나면 돈다 |
| `runner.runSync` | 바로 돌고 값을 돌려준다 | 무시한다 | `whenIdle`로 미루고 `undefined`를 돌려준다 |
| 실행 취소, 다시 실행 | 바로 한다 | 무시한다 | `whenIdle`로 미룬다 |
| 프로젝트 열기 | 바로 연다 | 열지 않고 알린다 | `whenIdle`로 미룬다 |
| 되돌릴 것이 없는 실행(`recordHistory: false`) | 돈다 | 돈다 | 돈다 |

- 가운데 칸과 오른쪽 칸에 모두 해당하면 가운데 칸을 따른다.
- 되돌릴 것이 없는 실행은 재거나 색을 칠하는 일이다. 편집을 열지 않으니 기다리지도 않는다. 다만 다른 명령이 도는 동안에는 이것도 무시한다.
- 기다리는 것은 편집이든 `whenIdle`로 미룬 일이든 온 순서대로 처리한다. 예를 들어 반영 중에 Ctrl+Z를 누르고 바로 다시 그리면, 앞 스트로크를 되돌린 다음 새 스트로크를 연다. 미룬 일이 남아 있으면 새 편집도 그 뒤에 선다.
- 앞의 것이 실패하거나 취소돼도 뒤의 것은 이어서 진행한다.
- `whenIdle`에 넘긴 일은 그 자리에서 끝나야 한다. 편집을 연 채로 돌아오면 안 된다.
- 기다릴 것이 없으면 `begin`, `runSync`, `whenIdle`, `undo`는 같은 호출 안에서 바로 일한다. 지금도 그렇고, 이것에 기대는 코드와 테스트가 있다.
- 미룬 `runSync`는 시작할 때 대상 메시가 이미 없으면 아무 일도 하지 않는다. 돌려준 값을 쓰는 곳은 세 곳(복제와 분석 그룹을 만든 뒤의 토스트, 원점으로 옮긴 뒤의 안내 문구)이다. 셋 다 `whenIdle` 안에서 명령을 부른다. 그래서 미뤄져도 토스트와 문구가 나온다.
- 무시할 때 따로 알리지 않는다. 지금 `runner.busy`일 때와 같다.

이 규칙은 버릴 코드로 만들어 실제 Worker 엔진에서 확인했다. 시작, 확정, 취소, 실패, 실행 취소, 다시 실행을 60개씩 무작위로 섞어 24번 돌렸고, 멈추거나 History와 엔진이 어긋난 적이 없다.

### 6.4 `CommandRunner`

`StepHost` 대신 `edits`를 받는다. 실행 하나는 `begin` → 실행 본문 → `commit`이고, 오류가 나거나 `markNoOp`이면 `cancel`이다. 바쁨 표시, 한 번에 하나만 실행, 중단 신호, `lastError`, 오류 토스트, `recordHistory: false`는 지금과 같다. 그래서 `runner.run(...)`을 쓰는 코드는 고치지 않는다. 취소 뒤에 문서를 맞추는 `onAfterCancel`은 `Edits`로 옮긴다.

### 6.5 되돌리기와 History

- 엔진 단계는 항상 `skipEmpty`로 연다. 아무것도 바뀌지 않으면 엔진이 단계를 버리고 History 줄도 생기지 않는다.
- History 줄은 확정 알림에서만 만든다. 이름은 편집의 `label`과 `detail`이다. 이름을 예약하는 `setPendingHistoryLabel`과 직접 넣는 `pushHistoryStep` 호출은 없앤다.
- `editor.undo()`와 `redo()`는 `edits.whenIdle`을 쓴다. 명령이 도는 동안 무시하는 것은 지금과 같다.
- 메시를 건드린 편집이 취소되면 엔진은 다시 실행할 단계들을 버린다. 그때 History도 되돌려 둔 줄을 함께 지운다. 지금은 그 줄이 남아서 눌러도 반응이 없다. 6.3절의 시험에서 이 규칙과 "취소의 답을 기다린다"를 빼면 24번 중 3번 어긋났다.
- History에서 앞 단계를 누르면 지금처럼 그 수만큼 실행 취소한다. 줄과 단계가 하나씩 맞으므로 누른 자리로 간다. 되돌리기 메모리가 차서 엔진이 오래된 단계를 버린 경우에는 지금처럼 남은 단계까지만 돌아간다.

### 6.6 취소와 실패

- 메시의 모양, 배치, 추가와 삭제는 엔진의 `cancelStep()`이 되돌린다. Worker에서 점 40개를 찍고 취소해 보니 그려지는 모양이 시작과 똑같았다. 점이 다 반영된 뒤든 아직 줄을 서 있을 때든 같았다.
- 이름, 그룹, 폴리라인은 `edit.recordEntry`에 적은 `undo`가 되돌린다.
- 문서의 메시 목록은 지금처럼 취소 뒤에 `document.syncMeshes(store)`로 맞춘다.
- 엔진이 먼저 단계를 버리면(Worker 재시작, `clearHistory`) 편집은 취소로 끝나고, 엔진을 다시 부르지 않는다.
- 조각 스트로크는 찍은 점 하나가 실패해도 취소하지 않는다. 반영된 점은 남기고 확정한다. 하나도 반영되지 않았을 때만 취소한다.

### 6.7 도중에 끊겼을 때

손을 떼기 전에 도구가 바뀌거나 포인터를 빼앗긴 경우다.

| 하던 일 | 앞으로 | 지금과 비교 |
|---|---|---|
| 조각 스트로크 | 칠한 만큼 확정 | 같다 |
| 기즈모 이동, 회전 | 옮긴 만큼 확정 | 같다 |
| 기즈모 크기 | 포인터를 빼앗기면 그때 크기로 확정. 모드나 선택이 바뀌면 취소 | 같다 |
| Transform 숫자 문지르기 | 위치와 회전은 바뀐 값으로 확정. 크기는 취소 | 값은 같고, 단계가 하나가 된다 |
| FFD, ARAP 드래그 | 취소. 조절점도 시작 자리로 돌아간다 | 메시는 같다. 지금은 조절점이 옮겨진 채 남는다 |
| Kelvinlet 드래그 | 취소 | 같다 |

FFD와 ARAP은 손을 뗀 뒤 계산이 실패해도 똑같이 조절점을 돌려놓는다. 드래그를 시작할 때의 값을 기억해 두고 `edit.onEnd`에서 취소면 되돌린다.

**Transform의 숫자 칸**은 조작 하나가 편집 하나가 되게 한다.

- 문지르기: 값이 처음 바뀔 때 열고, 손을 떼면 확정한다. 편집을 열 수 없으면 값이 바뀌지 않는다. 위치와 회전은 지금처럼 메시가 바로 따라온다. 크기도 지금처럼 숫자만 바뀌다가 손을 뗄 때 적용한다. 꼭짓점을 모두 다시 쓰는 일이라 큰 메시에서는 바로 따라올 수 없다.
- 키보드(숫자, 방향키): Enter를 누르거나 칸을 떠날 때 한 번 적용한다. Esc를 누르면 원래 값으로 돌아간다. `ScrubInput`의 설명에는 이미 이렇게 적혀 있지만 실제로는 글자마다 적용되고, Esc로 나가도 값이 그대로 확정된다.
- 고치지 않고 나가면 아무 일도 하지 않는다. 지금은 칸을 눌렀다가 나오기만 해도 반올림한 값이 적용된다(1.23456789가 1.2346이 된다).
- +90° 같은 버튼: 누를 때마다 편집 하나다.

같은 숫자 칸을 도구 설정(두께, 간격 등)에 쓰는 곳은 문서를 바꾸지 않으므로 지금처럼 바로 바뀐다.

### 6.8 편집이 아닌 것

**프로젝트 열기**는 되돌릴 수 없으므로 편집이 아니다. `whenIdle`로 시작하고, 시작과 끝에 `store.clearHistory()`를 부른다. 앞의 것은 이전 장면의 기록을 비우고, 뒤의 것은 저장된 배치를 되살리면서 생긴 단계를 비운다. 끝에서 비우면 실행 취소를 눌러도 메시가 움직이지 않는 것을 확인했다. 편집이 열려 있으면 열지 않고, 지금 쓰는 안내 문구 자리에 이유를 적는다.

**파일 추가**도 되돌릴 수 없지만 기다릴 필요가 없다. 스트로크 도중에 파일이 들어오고 그 스트로크를 취소해도 들어온 메시는 남는 것을 확인했다.

---

## 7. 지금 코드에서 옮길 곳

이 목록은 TypeScript 컴파일러로 만들었다. 쇼케이스가 부르는 SDK 함수를 모두 뽑고, 그중 엔진을 바꾸는 36개(11절)를 부르는 자리에서 거꾸로 올라가 `runner`를 거치지 않는 길을 모았다.

History 이름은 화면에 보이는 영어 문구다. 이미 이름이 있는 곳은 그대로 두고, 없던 곳은 버튼 이름을 따랐다. `detail`에는 바꾸는 메시의 이름을 넣는다. 지금 Detach는 새로 생긴 메시의 이름을 적는데, 이름은 시작할 때 정하므로 앞으로는 원본의 이름을 적는다.

### 끌어서 바꾸는 것 (2단계)

| 자리 | 앞으로 | History 이름 |
|---|---|---|
| `features/sculpt/ux/use-sculpt-stroke.ts`, `sculpt-stroke.ts` | 메시를 잡은 순간 열고, 손을 떼면 `commit(stroke.done)`. `SculptStroke`는 단계를 모르게 되어 `StrokeSteps` 인자가 없어진다 | `Sculpt · Inflate (Vertex)`처럼 브러시의 이름. 지금은 Deflate가 Inflate로, Scrape와 Fill이 Flatten으로, Pinch가 Crease로, Strips가 Clay로, Grab은 `Grab`으로만 나온다 |
| `viewport/ux/use-gizmo.ts` 이동·회전 | `attachTransformControls`에 `store.scene` 대신, `drag(mesh)`가 편집을 열고 닫는 얇은 객체를 넘긴다 | `Move`, `Rotate` |
| 같은 파일 크기 | 누를 때 열고, 떼면 `commit(applyMeshScale(...))` | `Scale` |
| `features/transform/ux/use-transform-fields.ts`, `shared/ui/ScrubInput.tsx`, `LengthInput.tsx` | 6.7절 | `Move`, `Rotate`, `Scale` |
| `features/sculpt/ux/use-deform-drags.ts` 3곳 | 누를 때 열고, 떼면 계산을 `commit`에 넘긴다 | `FFD Drag`, `ARAP Drag`, `Kelvinlet Drag` |
| `PointerRouter`, `viewport/ux/viewport-runtime.ts`, `viewport/ux/view.ts`의 `stroking`, `strokeLanding`, `afterStroke` | 지운다. 큰 계산을 미루려고 읽던 `use-inspect-maps.ts`와 `use-object-info.ts`는 `whenIdle`과 `edits.current`를 본다 | |

### 한 번에 끝나는 것 (3단계)

모두 `runner.run`이나 이미 있는 명령을 부른다.

| 자리 | 지금 | History 이름 |
|---|---|---|
| `features/select/ux/use-face-selection-actions.ts` 추출, 분리, 삭제, 구멍 메우기 | 단계 없음 | `Extract Selected Faces`, `Detach Selected Faces`, `Delete Selected Faces`, `Fill Holes` |
| `editors/mesh/ViewportSelectionBar.tsx` 삭제, 분리, 돌출 | History에 직접 넣음 | 지금과 같다. 위와 같은 일은 실행 함수 하나를 함께 쓴다 |
| `features/sculpt/ux/use-deform-panel.ts` 버튼 4개 | 단계 없음 | `Apply FFD`, `Apply ARAP`, `Apply Kelvinlet`, `Apply XPBD` |
| `features/sculpt/ux/sculpt-remesh.ts` | 직접 엶 | `Remesh ROI` |
| `features/mesh-edit/ux/print-prep-ops.ts` 3곳 | 단계 없음 | `Hollow Mesh`, `Drain Hole`, `Surface Stamp` |
| `features/mesh-edit/ux/use-lattice.ts` 격자 채우기 | 단계 없음 | `Fill with Lattice` |
| `features/transform/ux/use-placement-picks.ts` 배치 찍기 | 단계 없음. History에는 추측한 이름 `Transform`으로 나온다 | `Lay Flat`, `Align to Axis`, `3-2-1 Alignment` |
| `features/collision/ux/use-collision-rules.ts`의 Nudge | 단계 없음. 충돌 패널에 있지만 메시의 배치를 바꾸므로 규칙 1에 해당한다 | `Nudge B toward A` |
| `features/mesh-edit/ux/segment-cut.ts` 2곳 | 직접 열고, History에도 직접 넣음 | 지금과 같다 |
| `editors/mesh/MeshToolStrip.tsx` 빠른 수리 4개 | 단계 없음 | 버튼 이름(`Auto Heal` 등) |
| `features/build-plate/ux/arrange.ts`, `multi-clone.ts` | 직접 엶 | `Arrange on Plate`, `Clone Mesh` |
| `features/inspect/ux/surface-path-actions.ts` 2곳 | 직접 엶 | `Trim Along Path`, `Split Along Path` |
| `features/polylines/ux/polyline-actions.ts`, `polyline-list.ts`, `shared/domain/polyline-history.ts` | 직접 엶, 직접 적음 | 폴리라인만 바뀌면 `Edit Polylines`, 메시가 생기면 `Tube`, `Extrude` |
| `features/points/ux/use-point-cloud-ops.ts` 2곳 | 단계 없음 | `Reconstruct Surface`, `Point Cloud Hull` |
| `features/home/ux/use-create-primitive.ts`, `features/mesh-edit/ux/use-text-tool.ts`, `use-relief-tool.ts`의 추가 | 단계 없음 | `Add Mesh` |
| `engine/ops/`의 `inOneStep`(7곳에서 씀)과 `duplicateMesh` | 직접 엶 | 단계를 여는 코드만 지운다. 부르는 명령이 이미 편집을 연다 |

**그룹과 잠금** (3단계)

- `GroupsBar.tsx`의 그룹 만들기와 `use-named-groups.ts`의 그룹 풀기는 이미 있는 명령(`commands.scene.createGroup`, `removeGroup`)을 부른다.
- `use-named-groups.ts`의 "Remove meshes"는 지금 단계를 직접 연다. 잠긴 메시도 함께 지우는데 `commands.scene.remove`는 잠긴 메시를 건너뛰므로, 그 명령 대신 `runner.runSync`로 묶는다. 이름은 `Remove Group Meshes`다.
- `SceneTreePanel.tsx`와 `MeshEditor.tsx`의 분석 그룹 만들기, 그룹에 메시 더하기는 지금 되돌릴 수 없다. 그룹 명령에 더해서 같은 방식으로 되돌린다. 이름은 `Create Group`, `Add to Group`이다.
- `commands.scene.setLocked`는 메시를 여러 개 받는다. 지금은 두 곳이 메시마다 한 번씩 불러서 단계가 여러 개 생긴다. 사용자가 한 번 한 일은 편집 하나로 묶는다.

**그 밖** (3단계)

- `io/project.ts`는 6.8절대로 고친다.
- `features/home/ui/MeshList.tsx`는 화면 어디에도 붙어 있지 않으면서 문서를 직접 바꾼다. 지운다. 씬 트리가 쓰는 `mesh-list.ts`는 남기고, 그 안에서 `MeshList.tsx`만 쓰던 `useMeshActions`(복제와 대칭)는 함께 지운다.
- `test-hook`의 `runRepair`도 `runner.run`을 부른다.

---

## 8. 쓰는 사람이 보게 될 변화

| 상황 | 지금 | 앞으로 |
|---|---|---|
| 기즈모 이동·회전, 변형, Select 패널의 면 편집, Hollow, Drain, Stamp, 격자 채우기, 점군에서 만들기, 충돌 패널의 Nudge | History에 없다 | 한 줄씩 나온다 |
| 기즈모로 크기 바꾸기, Lay Flat 같은 배치 찍기 | `Mesh Edit`, `Transform`처럼 추측한 이름으로 나온다 | 한 일의 이름으로 나온다 |
| History에서 앞 단계를 누른다 | 다른 자리로 갈 수 있다 | 누른 자리로 간다 |
| Transform 숫자를 문지른다 | 움직일 때마다 되돌리기 단계가 생긴다 | 한 번에 한 단계 |
| Transform 숫자를 키보드로 친다 | 글자마다 적용된다. 45를 치면 4도를 거친다 | Enter나 칸을 떠날 때 한 번 적용된다. Esc는 원래 값 |
| Transform 숫자 칸을 눌렀다가 고치지 않고 나온다 | 반올림한 값이 적용되고 History에 줄이 생긴다 | 아무 일도 없다 |
| 여러 메시를 한 번에 잠근다 | 메시마다 한 단계 | 한 단계 |
| Groups 막대에서 그룹을 만들거나 푼다, 그룹에 메시를 더한다, 분석 그룹을 만든다 | 실행 취소가 안 된다 | 된다 |
| 브러시나 기즈모를 누르고 있는 동안 Delete 같은 명령을 부른다 | 한 단계로 섞인다 | 무시된다 |
| 명령이 도는 동안 브러시나 기즈모를 누른다 | 명령과 섞인다 | 시작되지 않는다 |
| 기즈모를 끄는 중에 Ctrl+Z | 드래그가 취소된다 | 무시된다. 조각과 같아진다 |
| 큰 메시에서 스트로크 직후 바로 다시 누른다 | 두 스트로크가 묶일 수 있다 | 따로 남는다. 앞 스트로크가 반영되는 동안의 점은 그 뒤에 나타난다 |
| FFD, ARAP 드래그가 끊기거나 계산이 실패한다 | 조절점이 옮겨진 채 남는다 | 시작 자리로 돌아간다 |
| 실행 취소한 뒤 시작한 일이 취소되거나 실패한다 | 눌러도 반응 없는 줄이 History에 남는다 | 그 줄이 사라진다. 메시를 건드리지 않았으면 다시 실행할 수 있다 |
| 씨앗 분할이나 그룹 메시 삭제가 도중에 실패한다 | 일부만 바뀐 채 남는다 | 시작 상태로 돌아간다 |
| 프로젝트를 열고 Ctrl+Z | 배치가 되돌아간다 | 아무 일도 없다. History는 빈 채로 시작한다 |

조각 스트로크의 감, 단축키, 버튼 자리는 그대로다.

---

## 9. ToolBox 설계에서 바뀌는 점

`2026-12-24-toolbox-design.md`를 이 문서에 맞춰 고쳤다.

1. **순서**: 이 설계를 먼저 한다. 도구의 입력 코드를 ToolBox 자리로 옮길 때 이미 편집을 쓰고 있어야 두 번 고치지 않는다.
2. **`CommandRunner`**: "바꾸지 않는다"를 "명령의 이름과 하는 일은 바꾸지 않는다. 단계를 여닫는 방법은 이 설계가 바꾼다"로 고쳤다.
3. **Create, Text, Relief 대화상자**: 그대로 두기로 했던 것을 도구로 바꿨다. 켜져 있는 동안 만들 모양을 미리 보여 주고 설정값을 가지므로, 이 문서 5.1절의 표로 보면 도구다. 지금은 서로를 닫는 코드가 네 곳에 따로 있고, 브러시와는 함께 켜져 있을 수 있다. 모양은 지금처럼 떠 있는 대화상자다.
4. **절단 위치와 축**: 지금은 명령의 상태와 `planeCutPreview`에 같은 값이 두 벌 있고, 패널의 effect 두 개가 둘을 맞춘다. 명령의 상태만 남긴다. 버튼과 팔레트가 함께 쓰는 실행 값은 명령의 상태에 둔다는 기준을 그 문서의 5.2절에 더했다.
5. **`stroking`과 `strokeLanding`**: 만드는 사람에게 맡겼던 항목을 지웠다. 이 설계가 `Edits`로 옮긴다.

---

## 10. 진행 순서

단계마다 PR 하나로 합칠 수 있고, 그 상태로 배포해도 된다.

**1단계. `Edits`를 만든다**
- SDK에 `Edits`를 넣고 `CommandRunner`가 그것을 쓰게 한다. `editor.undo`/`redo`가 `whenIdle`을 쓴다. 스트로크가 아직 `PointerRouter.afterStroke`를 쓰므로, 이 단계에서는 둘 다 확인한다. 아직 옮기지 않은 곳이 직접 연 단계 안에서 편집이 열리면 지금처럼 그 단계에 합쳐진다.
- 11절의 정적 테스트를 넣고, 아직 옮기지 않은 파일을 예외 목록에 적는다.
- 끝: 명령 직후의 실행 취소가 History와 맞는다. `runner.run`을 쓰는 코드는 고치지 않고 통과한다.

**2단계 전에 할 별도 PR**: ToolBox 문서 7절에 적힌 `#inSteps` 문제(큰 메시에서 스트로크가 뭉쳐서 반영됨)를 고친다. 2단계가 스트로크의 끝부분을 바꾸므로, 그 전에 고쳐야 감이 같은지 판단할 수 있다.

**2단계. 끌어서 바꾸는 것**
- 7절의 첫 표.
- 끝: 11절의 "같은 입력, 같은 연산" 검사를 통과하고, **직접 써 보고 브러시 감이 같다고 확인받는다.** 그 전에는 3단계를 시작하지 않는다.

**3단계. 한 번에 끝나는 것**
- 7절의 나머지. 같은 영역끼리 PR을 나눠도 된다.
- 끝: 예외 목록이 비고, 1절의 두 표가 모두 고쳐진다.

**4단계. 감시를 켠다**
- 11절의 실행 중 감시를 `test-hook`과 테스트 도우미에 넣는다.
- 끝: 브라우저 검사 전체가 감시를 켠 채 통과한다.

그다음 ToolBox 1단계로 간다. `docs/`의 HTML 문서는 ToolBox 5단계에서 한 번에 고치고, 이 설계의 1단계에서는 맨 위에 구조를 옮기는 중이라는 한 줄만 적는다.

---

## 11. 검증

**단위 테스트 (SDK, 가짜 엔진)**
- 6.3절 표의 칸마다 하나씩. 반영 중에 세 번 연달아 시작한 경우, 기다리는 동안 `commit`이나 `cancel`한 경우, 미룬 일과 기다리던 편집의 순서, 앞의 것이 실패한 경우를 포함한다.
- `onEnd`가 확정과 취소에서 한 번씩 불린다. `after`가 실패하면 취소된다. `signal`이 끊기면 열린 편집만 취소되고 반영 중인 편집은 끝까지 간다.
- 엔진이 먼저 단계를 버린 경우, 에디터가 없어진 경우.

**단위 테스트 (쇼케이스, 실제 엔진과 Worker)**: 1절의 두 표를 줄마다 테스트로 만든다. 지금 `test/segment-cut-worker.test.ts`처럼 Worker를 띄워서 한다. 7절에서 옮긴 자리마다 "단계 1개, History 1줄, 되돌리면 처음으로"를 확인하고, 중간에 실패시켜 시작 상태로 돌아가는지 본다.

**정적 테스트**: `test/architecture-boundaries.test.ts`에 더한다.
- 쇼케이스 `src/`에서 `beginStep`, `endStep`, `cancelStep`, `setPendingHistoryLabel`을 부르지 않는다. `pushHistoryStep`은 `history-stack.ts`만 부른다.
- 그룹, 이름, 잠금을 바꾸는 문서 함수는 `editor-core/commands/`만 부른다.
- 엔진을 바꾸는 함수는 목록에 적은 파일만 부른다. 목록에 없는 파일이 부르면 실패하고, 새 파일을 넣을 때는 "단계 1개, History 1줄" 테스트를 함께 넣는다. 위의 두 규칙에 붙는 예외 목록과 달리, 이 목록은 비우지 않고 계속 관리한다. 함수는 36개다.
  - 추가와 삭제: `addMesh`, `removeMesh`, `addHeightfield`, `reconstructPointCloud`, `convexHull`, `convexHullOfPoints`, `extractSelectedFaces`
  - 배치: `setPlacement`, `drag`, `moveWithCollision`, `register`, `registerMultistage`, `alignByLandmarks`, `alignToFittedPrimitive`
  - 모양: `edit`, `repair`, `cut`, `join`, `wrap`, `denoise`, `delaunayFlips`, `fillHoles`, `hollowMesh`, `punchDrainHole`, `placeMesh`, `latticeFill`, `extrudeFaces`, `extrudeBase`, `splitSelectedFaces`, `deleteSelectedFaces`, `applyDyntopo`, `dyntopoDab`, `applyFfd`, `applyArap`, `applyKelvinlet`, `applyXpbd`

**실행 중 감시**: 정적 테스트는 어느 파일이 부르는지만 보고, 편집 안에서 부르는지는 모른다. 그래서 `whenIdle`일 때 엔진과 History를 비교한다. 엔진의 `undoCount`가 History 커서보다 크거나 `redoCount`가 커서 뒤의 줄 수와 다르면, 어긋난 것이므로 콘솔에 오류를 남긴다. `scripts/showcase-check.mjs`는 콘솔 오류가 하나라도 있으면 실패하므로, 지금 있는 시나리오가 그대로 감시가 된다. History는 100줄까지만 남기므로 줄이 100개면 `undoCount`는 비교하지 않는다. 되돌리기 메모리가 차서 엔진이 오래된 단계를 버리면 커서가 `undoCount`보다 커지는데, 이것은 오류가 아니다. 감시는 실제로 실행된 길만 본다.

**같은 입력, 같은 연산 (2단계)**: 코드를 바꾸기 전에 브러시 12개와 마스크에 정해진 포인터 움직임을 넣고 엔진에 보낸 연산 목록을 저장한다. 바꾼 뒤에도 같은 목록이 나와야 한다. 누르고 있기, Alt+클릭, Ctrl+휠, 도중에 끊기, 대칭, 메시 사이 이동을 포함한다. 정해진 시간에 답하는 가짜 엔진을 쓰면 컴퓨터 속도와 상관없이 같은 목록이 나온다. 앞 스트로크가 반영되는 동안 다시 누르는 경우는 일부러 바꾸는 것이므로 빼고 따로 테스트한다. ToolBox 2단계가 이 기록을 다시 쓴다.

**속도**: 삼각형 100만 개 메시에서 같은 드래그를 했을 때 찍힌 횟수와 가장 긴 멈춤이 단계 전보다 나빠지지 않는다.

**브라우저 검사**: 기존 검사는 바뀐 동작에 기대는 줄 말고는 고치지 않고 통과해야 한다.

---

## 12. 제가 정한 것

요청에 없어서 제가 정했다. 다르게 하고 싶은 것이 있으면 바꾼다.

1. 편집이 열려 있는 동안 들어온 명령과 실행 취소는 무시한다. 앞 편집이 반영 중일 때만 기다린다. 그래서 기즈모를 끄는 중의 Ctrl+Z도 무시된다.
2. 사용자가 한 번 한 일은 메시가 여러 개여도 편집 하나다.
3. Transform 숫자는 문지르면 한 단계가 되고, 키보드로 친 값은 Enter나 칸을 떠날 때 적용된다.
4. FFD와 ARAP 드래그가 끊기거나 실패하면 조절점도 시작 자리로 돌아간다.
5. 그룹에 메시를 더하는 것과 분석 그룹을 만드는 것도 실행 취소가 된다.
6. 새로 나오는 History 이름은 7절의 표와 같다.
7. 쓰이지 않는 `MeshList.tsx`를 지운다.
8. 이 설계를 ToolBox보다 먼저 하고, `#inSteps` PR은 이 설계의 2단계 앞에 둔다.

## 13. 만드는 사람에게 맡기는 것

- `Edits` 안에서 상태를 표현하는 방법과 비공개 이름, `onEnd`에 여러 개를 등록했을 때 부르는 순서.
- 기다릴 것이 없을 때 바로 부르는 방법. `SceneStore.settleStep()`은 기다릴 것이 없어도 `Promise`를 돌려주고, 취소의 답은 기다리지 않는다. 취소하면 `redoCount`가 1ms쯤 뒤에 바뀐다. 확정이든 취소든 답을 기다리는 단계가 있는지 알려 주는 읽기 전용 값과, 그 답을 기다리는 방법을 `SceneStore`에 더하기를 권한다. 더하는 것은 공개 API를 깨지 않는다.
- 기즈모에 넘기는 얇은 객체. `attachTransformControls`가 쓰는 것은 `placement`, `matrix4`, `drag`, `onChanges`뿐이다. 편집을 열 수 없으면 `active`가 `false`인 드래그를 돌려주면 된다. 그러면 나머지 동작이 무시된다. 기다려야 하면 마지막 자세만 들고 있다가 `ready` 뒤에 보낸다.
- `ScrubInput`에 더할 속성의 모양.
- 이름 없는 단계의 이름을 추측하는 `describeOperation`을 남길지. 옮기고 나면 쓰는 곳이 거의 없다.
- "같은 입력, 같은 연산" 기록의 형식.
