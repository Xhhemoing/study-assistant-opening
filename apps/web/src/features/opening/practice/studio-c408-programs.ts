import type { C408Program } from "@aistudy/domain/symbolic-equivalence";

export type StudioC408ProgramId = "pointer_alias" | "uaf_dangling" | "stack_push_pop";

export type StudioC408PredictionOption = Readonly<{
  id: string;
  label: string;
  expectKind: "value" | "failure";
  expectValue?: number;
  expectFailure?: string;
}>;

export type StudioC408TeachingProgram = Readonly<{
  id: StudioC408ProgramId;
  title: string;
  badge: "教学程序 · 408 C 子集虚拟机实跑";
  promptQuestion: string;
  sourceLines: readonly string[];
  pcToLine: readonly number[];
  program: C408Program;
  options: readonly StudioC408PredictionOption[];
  explanation: string;
}>;

/**
 * Curated deterministic C-subset teaching programs executed live on `@aistudy/domain/symbolic-equivalence`'s
 * `runCSubset408` VM (honestly tagged as teaching programs, never disguised as past exam papers).
 */
export const STUDIO_C408_PROGRAMS: Readonly<Record<StudioC408ProgramId, StudioC408TeachingProgram>> = {
  pointer_alias: {
    id: "pointer_alias",
    title: "链表/指针别名：改 *q 会不会连带改掉 *p？",
    badge: "教学程序 · 408 C 子集虚拟机实跑",
    promptQuestion: "p 与 q 指向同一堆节点（初始 val = 10），执行 q->val = 42 后，读取 p->val 的值是多少？",
    sourceLines: [
      "1. Node *p = alloc({ val: 10 });",
      "2. Node *q = p;              // q 与 p 共享同一对象代次",
      "3. q->val = 42;              // 通过别名 q 改写堆成员",
      "4. int ans = p->val;         // 再从 p 读取 val",
      "5. return ans;",
    ],
    pcToLine: [1, 2, 3, 3, 4, 4, 5],
    program: {
      instructions: [
        { op: "alloc", target: "p", fields: { val: 10 } },
        { op: "assign", target: "q", value: { variable: "p" } },
        { op: "field", target: "q_val_ptr", pointer: { variable: "q" }, field: "val" },
        { op: "store", pointer: { variable: "q_val_ptr" }, value: 42 },
        { op: "field", target: "p_val_ptr", pointer: { variable: "p" }, field: "val" },
        { op: "load", target: "ans", pointer: { variable: "p_val_ptr" } },
        { op: "return", value: { variable: "ans" } },
      ],
    },
    options: [
      { id: "stays_10", label: "仍是 10（q 是值拷贝）", expectKind: "value", expectValue: 10 },
      { id: "becomes_42", label: "变成 42（p、q 指向同一堆对象）", expectKind: "value", expectValue: 42 },
    ],
    explanation:
      "指针赋值 q = p 只复制地址与代次，不复制堆对象；通过 q->val 改值会直接修改堆中同一个 objectId 的 val 成员。",
  },
  uaf_dangling: {
    id: "uaf_dangling",
    title: "释放后悬空指针（Use-After-Free）触发时机",
    badge: "教学程序 · 408 C 子集虚拟机实跑",
    promptQuestion: "释放节点 p 之后，再经由旧别名 q 读取 q->val，408 内存虚拟机如何裁决？",
    sourceLines: [
      "1. Node *p = alloc({ val: 7 });",
      "2. Node *q = p;              // 记下旧别名 q",
      "3. free(p);                  // 回收堆节点（live → false）",
      "4. int x = q->val;           // 试图解引用已释放对象",
      "5. return x;",
    ],
    pcToLine: [1, 2, 3, 4, 4, 5],
    program: {
      instructions: [
        { op: "alloc", target: "p", fields: { val: 7 } },
        { op: "assign", target: "q", value: { variable: "p" } },
        { op: "free", pointer: { variable: "p" } },
        { op: "field", target: "q_val_ptr", pointer: { variable: "q" }, field: "val" },
        { op: "load", target: "x", pointer: { variable: "q_val_ptr" } },
        { op: "return", value: { variable: "x" } },
      ],
    },
    options: [
      { id: "reads_7", label: "正常读出旧值 7", expectKind: "value", expectValue: 7 },
      { id: "uaf_fault", label: "触发 use_after_free（悬空指针违规）", expectKind: "failure", expectFailure: "use_after_free" },
    ],
    explanation:
      "free(p) 将该堆对象的存活标记置为失效后，所有指向同一 objectId 的别名指针都立刻变为悬空指针；在链栈出栈前必须先保存 next 指针再释放。",
  },
  stack_push_pop: {
    id: "stack_push_pop",
    title: "顺序栈 top=-1 约定：越界读写边界检查",
    badge: "教学程序 · 408 C 子集虚拟机实跑",
    promptQuestion: "容量为 2 的顺序栈（top 初值 -1），连续压入 2 个元素后若未判满直接再压第 3 个，会发生什么？",
    sourceLines: [
      "1. int S[2]; int top = -1;",
      "2. top = top + 1; S[top] = 11;   // top=0, 存入 S[0]",
      "3. top = top + 1; S[top] = 22;   // top=1, 栈已满",
      "4. top = top + 1; S[top] = 33;   // top=2, 越界访问 S[2]!",
    ],
    pcToLine: [1, 1, 2, 2, 2, 3, 3, 3, 4, 4, 4],
    program: {
      instructions: [
        { op: "alloc", target: "S", length: 2 },
        { op: "const", target: "top", value: -1, type: "int" },
        { op: "binary", target: "top", operator: "+", left: { variable: "top" }, right: 1 },
        { op: "index", target: "slot0", pointer: { variable: "S" }, index: { variable: "top" } },
        { op: "store", pointer: { variable: "slot0" }, value: 11 },
        { op: "binary", target: "top", operator: "+", left: { variable: "top" }, right: 1 },
        { op: "index", target: "slot1", pointer: { variable: "S" }, index: { variable: "top" } },
        { op: "store", pointer: { variable: "slot1" }, value: 22 },
        { op: "binary", target: "top", operator: "+", left: { variable: "top" }, right: 1 },
        { op: "index", target: "slot2", pointer: { variable: "S" }, index: { variable: "top" } },
        { op: "store", pointer: { variable: "slot2" }, value: 33 },
      ],
    },
    options: [
      { id: "stores_33", label: "正常存入 33 并返回", expectKind: "value", expectValue: 33 },
      { id: "oob_fault", label: "触发 out_of_bounds（top==MaxSize-1 未判满）", expectKind: "failure", expectFailure: "out_of_bounds" },
    ],
    explanation:
      "top 初值为 -1 时，满栈条件是 top == MaxSize - 1（即 top == 1）；未判满继续 ++top 访问 S[2] 会被虚拟机确定性拦截为 out_of_bounds。",
  },
};

export const STUDIO_C408_PROGRAM_LIST: readonly StudioC408TeachingProgram[] = [
  STUDIO_C408_PROGRAMS.pointer_alias,
  STUDIO_C408_PROGRAMS.uaf_dangling,
  STUDIO_C408_PROGRAMS.stack_push_pop,
];
