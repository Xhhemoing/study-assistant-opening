import type { C408Instruction, C408Program } from "@aistudy/domain/symbolic-equivalence";

export type StudioC408ProgramId = "pointer_alias" | "uaf_dangling" | "stack_push_pop";

export type StudioC408PredictionOption = Readonly<{
  id: string;
  label: string;
  expectKind: "value" | "failure";
  expectValue?: number;
  expectFailure?: string;
}>;

export type StudioC408LineBlock = Readonly<{
  line: number;
  source: string;
  instructions: readonly C408Instruction[];
}>;

export type StudioC408Mutation = Readonly<{
  id: string;
  kind: "inverse_prediction" | "crash_to_patch";
  label: string;
  rationaleZh: string;
  lineBlocks: readonly StudioC408LineBlock[];
}>;

export type StudioC408TeachingProgram = Readonly<{
  id: StudioC408ProgramId;
  title: string;
  badge: "教学程序 · 408 C 子集虚拟机实跑";
  promptQuestion: string;
  lineBlocks: readonly StudioC408LineBlock[];
  sourceLines: readonly string[];
  pcToLine: readonly number[];
  program: C408Program;
  options: readonly StudioC408PredictionOption[];
  mutations: readonly StudioC408Mutation[];
  explanation: string;
}>;

/**
 * Deterministically compiles atomic source line blocks into `{ sourceLines, program, pcToLine }`,
 * guaranteeing multi-instruction lines (e.g., `field` + `store`) can never drift out of sync with `pcToLine`.
 */
export function compileC408LineBlocks(lineBlocks: readonly StudioC408LineBlock[]): Readonly<{
  sourceLines: readonly string[];
  pcToLine: readonly number[];
  program: C408Program;
}> {
  const sourceLines: string[] = [];
  const pcToLine: number[] = [];
  const instructions: C408Instruction[] = [];
  for (const block of lineBlocks) {
    sourceLines.push(block.source);
    for (const instr of block.instructions) {
      instructions.push(instr);
      pcToLine.push(block.line);
    }
  }
  return {
    sourceLines,
    pcToLine,
    program: { instructions },
  };
}

function buildProgram(input: {
  id: StudioC408ProgramId;
  title: string;
  promptQuestion: string;
  lineBlocks: readonly StudioC408LineBlock[];
  options: readonly StudioC408PredictionOption[];
  mutations: readonly StudioC408Mutation[];
  explanation: string;
}): StudioC408TeachingProgram {
  const compiled = compileC408LineBlocks(input.lineBlocks);
  return {
    id: input.id,
    title: input.title,
    badge: "教学程序 · 408 C 子集虚拟机实跑",
    promptQuestion: input.promptQuestion,
    lineBlocks: input.lineBlocks,
    sourceLines: compiled.sourceLines,
    pcToLine: compiled.pcToLine,
    program: compiled.program,
    options: input.options,
    mutations: input.mutations,
    explanation: input.explanation,
  };
}

const POINTER_ALIAS_BLOCKS: readonly StudioC408LineBlock[] = [
  {
    line: 1,
    source: "1. Node *p = alloc({ val: 10 });",
    instructions: [{ op: "alloc", target: "p", fields: { val: 10 } }],
  },
  {
    line: 2,
    source: "2. Node *q = p;              // q 与 p 共享同一对象代次",
    instructions: [{ op: "assign", target: "q", value: { variable: "p" } }],
  },
  {
    line: 3,
    source: "3. q->val = 42;              // 通过别名 q 改写堆成员",
    instructions: [
      { op: "field", target: "q_val_ptr", pointer: { variable: "q" }, field: "val" },
      { op: "store", pointer: { variable: "q_val_ptr" }, value: 42 },
    ],
  },
  {
    line: 4,
    source: "4. int ans = p->val;         // 再从 p 读取 val",
    instructions: [
      { op: "field", target: "p_val_ptr", pointer: { variable: "p" }, field: "val" },
      { op: "load", target: "ans", pointer: { variable: "p_val_ptr" } },
    ],
  },
  {
    line: 5,
    source: "5. return ans;",
    instructions: [{ op: "return", value: { variable: "ans" } }],
  },
];

const UAF_DANGLING_BLOCKS: readonly StudioC408LineBlock[] = [
  {
    line: 1,
    source: "1. Node *p = alloc({ val: 7 });",
    instructions: [{ op: "alloc", target: "p", fields: { val: 7 } }],
  },
  {
    line: 2,
    source: "2. Node *q = p;              // 记下旧别名 q",
    instructions: [{ op: "assign", target: "q", value: { variable: "p" } }],
  },
  {
    line: 3,
    source: "3. free(p);                  // 回收堆节点（live → false）",
    instructions: [{ op: "free", pointer: { variable: "p" } }],
  },
  {
    line: 4,
    source: "4. int x = q->val;           // 试图解引用已释放对象",
    instructions: [
      { op: "field", target: "q_val_ptr", pointer: { variable: "q" }, field: "val" },
      { op: "load", target: "x", pointer: { variable: "q_val_ptr" } },
    ],
  },
  {
    line: 5,
    source: "5. return x;",
    instructions: [{ op: "return", value: { variable: "x" } }],
  },
];

const STACK_PUSH_POP_BLOCKS: readonly StudioC408LineBlock[] = [
  {
    line: 1,
    source: "1. int S[2]; int top = -1;",
    instructions: [
      { op: "alloc", target: "S", length: 2 },
      { op: "const", target: "top", value: -1, type: "int" },
    ],
  },
  {
    line: 2,
    source: "2. top = top + 1; S[top] = 11;   // top=0, 存入 S[0]",
    instructions: [
      { op: "binary", target: "top", operator: "+", left: { variable: "top" }, right: 1 },
      { op: "index", target: "slot0", pointer: { variable: "S" }, index: { variable: "top" } },
      { op: "store", pointer: { variable: "slot0" }, value: 11 },
    ],
  },
  {
    line: 3,
    source: "3. top = top + 1; S[top] = 22;   // top=1, 栈已满",
    instructions: [
      { op: "binary", target: "top", operator: "+", left: { variable: "top" }, right: 1 },
      { op: "index", target: "slot1", pointer: { variable: "S" }, index: { variable: "top" } },
      { op: "store", pointer: { variable: "slot1" }, value: 22 },
    ],
  },
  {
    line: 4,
    source: "4. top = top + 1; S[top] = 33;   // top=2, 越界访问 S[2]!",
    instructions: [
      { op: "binary", target: "top", operator: "+", left: { variable: "top" }, right: 1 },
      { op: "index", target: "slot2", pointer: { variable: "S" }, index: { variable: "top" } },
      { op: "store", pointer: { variable: "slot2" }, value: 33 },
    ],
  },
];

/**
 * Curated deterministic C-subset teaching programs executed live on `@aistudy/domain/symbolic-equivalence`'s
 * `runCSubset408` VM (honestly tagged as teaching programs, never disguised as past exam papers).
 */
export const STUDIO_C408_PROGRAMS: Readonly<Record<StudioC408ProgramId, StudioC408TeachingProgram>> = {
  pointer_alias: buildProgram({
    id: "pointer_alias",
    title: "链表/指针别名：改 *q 会不会连带改掉 *p？",
    promptQuestion: "p 与 q 指向同一堆节点（初始 val = 10），执行 q->val = 42 后，读取 p->val 的值是多少？",
    lineBlocks: POINTER_ALIAS_BLOCKS,
    options: [
      { id: "stays_10", label: "仍是 10（q 是值拷贝）", expectKind: "value", expectValue: 10 },
      { id: "becomes_42", label: "变成 42（p、q 指向同一堆对象）", expectKind: "value", expectValue: 42 },
    ],
    mutations: [
      {
        id: "inverse_copy_node",
        kind: "inverse_prediction",
        label: "反向验算：把第 2 行改为独立分配 Node *q = alloc({ val: 10 })",
        rationaleZh: "亲手把地址赋值改为独立分配，对象 ID 分离后返回值立刻从 42 变成 10——验证「值拷贝」心智模型对应的真实代码语义。",
        lineBlocks: [
          POINTER_ALIAS_BLOCKS[0]!,
          {
            line: 2,
            source: "2. Node *q = alloc({ val: 10 }); // 改为独立堆对象（新 objectId）",
            instructions: [{ op: "alloc", target: "q", fields: { val: 10 } }],
          },
          POINTER_ALIAS_BLOCKS[2]!,
          POINTER_ALIAS_BLOCKS[3]!,
          POINTER_ALIAS_BLOCKS[4]!,
        ],
      },
    ],
    explanation:
      "指针赋值 q = p 只复制地址与代次，不复制堆对象；通过 q->val 改值会直接修改堆中同一个 objectId 的 val 成员。",
  }),
  uaf_dangling: buildProgram({
    id: "uaf_dangling",
    title: "释放后悬空指针（Use-After-Free）触发时机",
    promptQuestion: "释放节点 p 之后，再经由旧别名 q 读取 q->val，408 内存虚拟机如何裁决？",
    lineBlocks: UAF_DANGLING_BLOCKS,
    options: [
      { id: "reads_7", label: "正常读出旧值 7", expectKind: "value", expectValue: 7 },
      { id: "uaf_fault", label: "触发 use_after_free（悬空指针违规）", expectKind: "failure", expectFailure: "use_after_free" },
    ],
    mutations: [
      {
        id: "patch_read_before_free",
        kind: "crash_to_patch",
        label: "调序止血：交换第 3 行 free(p) 与第 4 行读取 q->val",
        rationaleZh: "先读出所需成员再执行 free(p)，彻底消除悬空指针违规并确定性返回 7。",
        lineBlocks: [
          UAF_DANGLING_BLOCKS[0]!,
          UAF_DANGLING_BLOCKS[1]!,
          { ...UAF_DANGLING_BLOCKS[3]!, line: 3, source: "3. int x = q->val;           // 先读取所需成员" },
          { ...UAF_DANGLING_BLOCKS[2]!, line: 4, source: "4. free(p);                  // 再安全回收堆节点" },
          UAF_DANGLING_BLOCKS[4]!,
        ],
      },
    ],
    explanation:
      "free(p) 将该堆对象的存活标记置为失效后，所有指向同一 objectId 的别名指针都立刻变为悬空指针；在链栈出栈前必须先保存 next 指针再释放。",
  }),
  stack_push_pop: buildProgram({
    id: "stack_push_pop",
    title: "顺序栈 top=-1 约定：越界读写边界检查",
    promptQuestion: "容量为 2 的顺序栈（top 初值 -1），连续压入 2 个元素后若未判满直接再压第 3 个，会发生什么？",
    lineBlocks: STACK_PUSH_POP_BLOCKS,
    options: [
      { id: "stores_33", label: "正常存入 33 并返回", expectKind: "value", expectValue: 33 },
      { id: "oob_fault", label: "触发 out_of_bounds（top==MaxSize-1 未判满）", expectKind: "failure", expectFailure: "out_of_bounds" },
    ],
    mutations: [
      {
        id: "patch_guard_capacity",
        kind: "crash_to_patch",
        label: "扩容/判满止血：将第 1 行容量改为 S[3] 并返回栈顶",
        rationaleZh: "将容量扩至 3 后 top == 2 仍在合法区间 [0, MaxSize-1]，消除 out_of_bounds 越界违规。",
        lineBlocks: [
          {
            line: 1,
            source: "1. int S[3]; int top = -1;       // MaxSize = 3",
            instructions: [
              { op: "alloc", target: "S", length: 3 },
              { op: "const", target: "top", value: -1, type: "int" },
            ],
          },
          STACK_PUSH_POP_BLOCKS[1]!,
          STACK_PUSH_POP_BLOCKS[2]!,
          STACK_PUSH_POP_BLOCKS[3]!,
          {
            line: 5,
            source: "5. return S[top];",
            instructions: [
              { op: "load", target: "top_val", pointer: { variable: "slot2" } },
              { op: "return", value: { variable: "top_val" } },
            ],
          },
        ],
      },
    ],
    explanation:
      "top 初值为 -1 时，满栈条件是 top == MaxSize - 1（即 top == 1）；未判满继续 ++top 访问 S[2] 会被虚拟机确定性拦截为 out_of_bounds。",
  }),
};

export const STUDIO_C408_PROGRAM_LIST: readonly StudioC408TeachingProgram[] = [
  STUDIO_C408_PROGRAMS.pointer_alias,
  STUDIO_C408_PROGRAMS.uaf_dangling,
  STUDIO_C408_PROGRAMS.stack_push_pop,
];
