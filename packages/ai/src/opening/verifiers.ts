export { verifyChain } from "./w3-chain";
export { verifyStep, verifyStepJSON, type StepProbe } from "./w3-probe";
export {
  scalar,
  derivative,
  limitAt,
  equations,
  substitution,
  unsure,
  type Domain,
  type Equation,
  type Substitution,
  type Result,
} from "./w3-expression";
export {
  pageTrace,
  tcpTrace,
  elementary,
  type PageRow,
  type TcpRow,
  type TcpState,
  type Matrix,
  type RowOp,
} from "./w3-machines";
export {
  verifyProbe,
  firstBroken,
  priorState,
  update,
  decide,
  type Evidence,
  type Outcome,
  type Probe,
  type Revision,
  type Verdict,
} from "./anti-sycophancy-gate";
