import {
  makeRat,
  parseRatString,
  type OracleOutcome,
  type StoredVariantRecord,
} from "./structural-variant-families";

export function evaluateStoredVariantOracle(record: StoredVariantRecord, rawAnswer: unknown): OracleOutcome {
  switch (record.family) {
    case "lhopital": {
      const { branch, numScale, denConst } = record.instance;
      const trueApplicable = branch === "zero_zero_valid";
      let valueStr: string;
      if (rawAnswer && typeof rawAnswer === "object" && "value" in rawAnswer) {
        const obj = rawAnswer as { lhopitalApplicable?: unknown; value?: unknown };
        if (typeof obj.lhopitalApplicable !== "boolean" || typeof obj.value !== "string") {
          return { outcome: "unverified", reason: "unsupported" };
        }
        if (obj.lhopitalApplicable !== trueApplicable) {
          return { outcome: "incorrect", failedCheck: "false_lhopital_applicability_claim" };
        }
        valueStr = obj.value;
      } else if (typeof rawAnswer === "string") {
        valueStr = rawAnswer;
      } else {
        return { outcome: "unverified", reason: "unsupported" };
      }
      if (valueStr.trim().toUpperCase() === "DIVERGENT") {
        return {
          outcome: "incorrect",
          failedCheck: branch === "oscillating_derivative_trap"
            ? "lhopital_oscillating_derivative_fallacy"
            : "limit_value_mismatch",
        };
      }
      const parsed = parseRatString(valueStr);
      if (!parsed) return { outcome: "unverified", reason: "ambiguous" };
      if (branch === "finite_nonzero_den_trap") {
        const blindTrap = makeRat(numScale, 1);
        if (parsed.n === blindTrap.n && parsed.d === blindTrap.d) {
          return { outcome: "incorrect", failedCheck: "lhopital_non_indeterminate_form" };
        }
        return parsed.n === "0"
          ? { outcome: "correct" }
          : { outcome: "incorrect", failedCheck: "limit_value_mismatch" };
      }
      const expected = makeRat(numScale, denConst);
      return parsed.n === expected.n && parsed.d === expected.d
        ? { outcome: "correct" }
        : { outcome: "incorrect", failedCheck: "limit_value_mismatch" };
    }
    case "substitution": {
      if (typeof rawAnswer !== "string") return { outcome: "unverified", reason: "unsupported" };
      const parsed = parseRatString(rawAnswer);
      if (!parsed) return { outcome: "unverified", reason: "ambiguous" };
      const { branch, lo, hi, kernelPower } = record.instance;
      const uLo = BigInt(lo * lo);
      const uHi = BigInt(hi * hi);
      const expected = branch === "cross_origin_split"
        ? (kernelPower === 0 ? makeRat(uLo + uHi, 1n) : makeRat(uLo * uLo + uHi * uHi, 2n))
        : (kernelPower === 0 ? makeRat(uHi - uLo, 1n) : makeRat(uHi * uHi - uLo * uLo, 2n));
      const unsplitTrap = kernelPower === 0 ? makeRat(uHi - uLo, 1n) : makeRat(uHi * uHi - uLo * uLo, 2n);
      if (branch === "cross_origin_split" && parsed.n === unsplitTrap.n && parsed.d === unsplitTrap.d) {
        return { outcome: "incorrect", failedCheck: "missing_origin_branch_split" };
      }
      return parsed.n === expected.n && parsed.d === expected.d
        ? { outcome: "correct" }
        : { outcome: "incorrect", failedCheck: "integral_value_mismatch" };
    }
    case "improper": {
      if (typeof rawAnswer !== "string") return { outcome: "unverified", reason: "unsupported" };
      const norm = rawAnswer.trim().toUpperCase();
      const { branch, spanRight } = record.instance;
      if (branch === "interior_pole_divergent" || branch === "endpoint_hyperbolic_divergent") {
        if (norm === "0") return { outcome: "incorrect", failedCheck: "cauchy_principal_value_fallacy" };
        return norm === "DIVERGENT"
          ? { outcome: "correct" }
          : { outcome: "incorrect", failedCheck: "failed_divergence_detection" };
      }
      const parsed = parseRatString(rawAnswer);
      if (!parsed) return { outcome: "incorrect", failedCheck: "expected_convergent_rational" };
      const root = BigInt(Math.round(Math.sqrt(spanRight)));
      const expected = makeRat(2n * root, 1n);
      return parsed.n === expected.n && parsed.d === expected.d
        ? { outcome: "correct" }
        : { outcome: "incorrect", failedCheck: "improper_integral_value_mismatch" };
    }
    case "page_bits": {
      if (typeof rawAnswer !== "string") return { outcome: "unverified", reason: "unsupported" };
      const norm = rawAnswer.trim().toUpperCase();
      const { vaUnsigned32, pfn, decoySwappedIdxPfn, pdePresent, present } = record.instance;
      if (pdePresent === false || !present) {
        return norm === "PAGE_FAULT"
          ? { outcome: "correct" }
          : { outcome: "incorrect", failedCheck: "unhandled_page_fault" };
      }
      if (!/^0X[0-9A-F]+$/.test(norm)) return { outcome: "incorrect", failedCheck: "invalid_hex_address" };
      const ansVal = BigInt(norm);
      const offset = BigInt(vaUnsigned32) & 0xfffn;
      if (decoySwappedIdxPfn !== undefined && ansVal === ((BigInt(decoySwappedIdxPfn) << 12n) | offset)) {
        return { outcome: "incorrect", failedCheck: "swapped_pde_pte_index_bits" };
      }
      const expectedPa = (BigInt(pfn) << 12n) | offset;
      return ansVal === expectedPa
        ? { outcome: "correct" }
        : { outcome: "incorrect", failedCheck: "physical_address_bit_composition_error" };
    }
    case "list_unlink": {
      if (!Array.isArray(rawAnswer) || !rawAnswer.every((x) => typeof x === "string")) {
        return { outcome: "unverified", reason: "unsupported" };
      }
      const nextMap: Record<string, string | null> = { A: "B", B: "C", C: null };
      let head: string | null = "A";
      const p: string | null = "A";
      let q: string | null = null;
      const derefNext = (node: string | null): string | null | "ERR" => (node ? nextMap[node] ?? null : "ERR");
      for (const rawOp of rawAnswer) {
        const op = rawOp.trim();
        if (op === "q = p.next") {
          const v = derefNext(p);
          if (v === "ERR") return { outcome: "incorrect", failedCheck: "null_dereference" };
          q = v;
        } else if (op === "q = head") {
          q = head;
        } else if (op === "p.next = q.next") {
          const v = derefNext(q);
          if (!p || v === "ERR") return { outcome: "incorrect", failedCheck: "null_dereference" };
          nextMap[p] = v;
        } else if (op === "p.next = p.next.next") {
          const mid = derefNext(p);
          if (!p || mid === "ERR" || !mid) return { outcome: "incorrect", failedCheck: "premature_link_clobber" };
          nextMap[p] = nextMap[mid] ?? null;
        } else if (op === "head = head.next") {
          const v = derefNext(head);
          if (v === "ERR") return { outcome: "incorrect", failedCheck: "null_dereference" };
          head = v;
        } else if (op === "q.next = null") {
          if (!q) return { outcome: "incorrect", failedCheck: "null_dereference" };
          nextMap[q] = null;
        } else {
          return { outcome: "unverified", reason: "unsupported" };
        }
      }
      const chain: string[] = [];
      let cur = head;
      for (let step = 0; cur && step < 5; step += 1) {
        chain.push(cur);
        cur = nextMap[cur] ?? null;
      }
      if (cur !== null) return { outcome: "incorrect", failedCheck: "pointer_cycle_created" };
      if (record.instance.branch === "unlink_middle_keep_tail") {
        if (chain.join("->") !== "A->C") return { outcome: "incorrect", failedCheck: "premature_link_clobber" };
        if (nextMap.B !== null) return { outcome: "incorrect", failedCheck: "detached_node_next_not_cleared" };
        return { outcome: "correct" };
      }
      if (chain.join("->") !== "B->C" || nextMap.A !== null) {
        return { outcome: "incorrect", failedCheck: "head_unlink_incomplete" };
      }
      return { outcome: "correct" };
    }
    case "pv": {
      if (!rawAnswer || typeof rawAnswer !== "object") return { outcome: "unverified", reason: "unsupported" };
      const ans = rawAnswer as { semValue?: unknown; blockedIds?: unknown };
      if (typeof ans.semValue !== "number" || !Array.isArray(ans.blockedIds)) {
        return { outcome: "unverified", reason: "unsupported" };
      }
      let s: number = record.instance.initialPermits;
      const queue: string[] = [];
      for (const step of record.instance.schedule) {
        if (queue.includes(step.pid)) continue;
        if (step.op === "P") {
          if (s > 0) s -= 1;
          else queue.push(step.pid);
        } else if (queue.length > 0) {
          queue.shift();
        } else {
          s += 1;
        }
      }
      if (ans.semValue !== s || ans.blockedIds.join(",") !== queue.join(",")) {
        return { outcome: "incorrect", failedCheck: "pv_fifo_handoff_state_mismatch" };
      }
      return { outcome: "correct" };
    }
  }
}
