import { measurementExportSchema } from "@aistudy/contracts";
import { describe, expect, it } from "vitest";
import {
  buildMeasurementReport, buildPilotStatistics, estimateStudentClustering,
  evaluateCrossover, evaluateDelayedTransfer, evaluatePilotMonitoring,
  type PilotCrossoverStudent, type PilotMonitoringPlan,
} from "./index";

const observations = [
  ...[0, 2].map(outcome => ({ studentId: "one", outcome })),
  ...[4, 6, 8].map(outcome => ({ studentId: "two", outcome })),
];

const students = (
  sequence: PilotCrossoverStudent["sequence"], scores: [number | null, number | null][],
): PilotCrossoverStudent[] => scores.map(([period1, period2], index) => ({
  studentId: `${sequence}-${index}`, sequence, period1, period2,
}));

const crossover = [...students("AB", [[5, 1], [7, 1]]), ...students("BA", [[1, 5], [1, 7]])];
const preregistration = {
  endpointId: "hard-transfer", noAi: true, delayed: true, unseen: true, hard: true, margin: 0.2,
} as const;
const delayed = (lower: number, upper: number) => ({
  preregistration, interval: { endpointId: preregistration.endpointId, lower, upper },
});
const monitoring = (overrides: Partial<PilotMonitoringPlan> = {}): PilotMonitoringPlan => ({
  estimate: 5, variancePerEffectiveObservation: 1, maximumInformation: 100,
  previousInformation: [], primaryMethod: "obrien_fleming", ...overrides,
});

describe("student-cluster ICC", () => {
  it("uses unequal cluster sizes in both ANOVA and design effect", () => {
    const result = estimateStudentClustering(observations);
    expect(result).toMatchObject({ status: "estimated", students: 2, observations: 5 });
    expect(result.icc).toBeCloseTo(10 / 13, 12);
    expect(result.designEffect).toBeCloseTo(29 / 13, 12);
    expect(result.effectiveSampleSize).toBeCloseTo(65 / 29, 12);
  });

  it("truncates a negative MOM estimate at zero", () => {
    const result = estimateStudentClustering(observations.map((row, index) => ({
      ...row, outcome: [0, 2, 0, 1, 2][index]!,
    })));
    expect(result).toMatchObject({ status: "estimated", icc: 0, designEffect: 1, effectiveSampleSize: 5 });
  });

  it("reports too few students, singletons, constant clusters, and nonfinite data distinctly", () => {
    const cases = [
      [observations.slice(0, 2), "insufficient_clusters"],
      [[observations[0]!, observations[2]!], "no_within_cluster_degrees_of_freedom"],
      [observations.map(row => ({ ...row, outcome: 1 })), "zero_within_cluster_variance"],
      [observations.map(row => ({ ...row, outcome: Infinity })), "invalid_observations"],
    ] as const;
    for (const [data, status] of cases) {
      expect(estimateStudentClustering(data)).toMatchObject({
        status, icc: null, designEffect: null, effectiveSampleSize: null,
      });
    }
  });
});

describe("AB/BA crossover", () => {
  it("uses the signed difference of paired changes when carryover is undetected", () => {
    expect(evaluateCrossover(crossover)).toMatchObject({
      status: "crossover_estimated", carryoverPValue: 1, estimate: 5,
    });
  });

  it("uses Welch on complete sums and includes incomplete students in the period-one fallback", () => {
    const result = evaluateCrossover([
      ...students("AB", [[8, 2], [10, 2], [15, null]]),
      ...students("BA", [[1, 1], [3, 1], [0, null], [null, 9]]),
    ]);
    expect(result.status).toBe("carryover_detected_period1_fallback");
    expect(result.carryoverPValue).toBeCloseTo(1 - Math.sqrt(16 / 17), 10);
    expect(result.estimate).toBeCloseTo(29 / 3, 12);
  });

  it("uses fractional Welch degrees of freedom for unequal sequence variances", () => {
    const result = evaluateCrossover([
      ...students("AB", [[3, 1], [5, 1], [8, 1]]),
      ...students("BA", [[1, 1], [1, 2], [1, 3], [1, 4]]),
    ]);
    expect(result.status).toBe("crossover_estimated");
    expect(result.carryoverPValue).toBeCloseTo(0.17945656367239782, 10);
  });

  it("refuses to estimate with too few complete students, duplicated students, or zero Welch variance", () => {
    const cases = [
      crossover.slice(0, 3),
      [...crossover, crossover[0]!],
      [...students("AB", [[3, 1], [1, 3]]), ...students("BA", [[7, 1], [1, 7]])],
    ];
    for (const data of cases) {
      expect(evaluateCrossover(data)).toMatchObject({
        status: "insufficient_evidence", estimate: null, carryoverPValue: null,
      });
    }
  });
});

describe("delayed hard-transfer veto", () => {
  it.each([[-0.2, 0.5], [-0.19, -0.01]])("vetoes interval [%s, %s]", (lower, upper) => {
    expect(evaluateDelayedTransfer(delayed(lower, upper)).status).toBe("vetoed_by_delayed_transfer");
  });

  it("accepts an interval above the noninferiority margin with upper endpoint exactly zero", () => {
    expect(evaluateDelayedTransfer(delayed(-0.19, 0)).status).toBe("veto_not_triggered");
  });

  it("refuses to judge missing, unmatched, or malformed endpoints", () => {
    for (const evidence of [
      undefined, delayed(1, 0),
      { ...delayed(0, 1), interval: { endpointId: "practice", lower: 0, upper: 1 } },
    ]) {
      expect(evaluateDelayedTransfer(evidence)).toMatchObject({
        status: "insufficient_delayed_evidence", interval: null,
      });
    }
  });
});

describe("sequential monitoring", () => {
  it("defers adjudication for unknown information and any fraction strictly below one quarter", () => {
    expect(evaluatePilotMonitoring(monitoring(), null)).toMatchObject({
      status: "display_only", reason: "insufficient_information", informationFraction: null,
    });
    expect(evaluatePilotMonitoring(monitoring(), 24.99)).toMatchObject({
      status: "display_only", reason: "below_minimum_information", obrienFleming: null,
      mixture: { direction: null },
    });
    expect(evaluatePilotMonitoring(monitoring(), 25)).toMatchObject({ status: "monitoring" });
  });

  it("spends two-sided alpha across eligible looks, ignoring display-only looks", () => {
    const first = evaluatePilotMonitoring(monitoring({ previousInformation: [10] }), 50);
    expect(first.obrienFleming?.criticalZ).toBeCloseTo(2.771808, 5);
    expect(first.obrienFleming?.cumulativeAlpha).toBeCloseTo(0.005575, 5);
    const final = evaluatePilotMonitoring(monitoring({ previousInformation: [10, 50] }), 100);
    expect(final.obrienFleming?.criticalZ).toBeCloseTo(1.9793, 3);
    expect(final.obrienFleming?.cumulativeAlpha).toBe(0.05);
  });

  it("uses a normal mixture of variance one and inverts the same test into a confidence sequence", () => {
    const result = evaluatePilotMonitoring(monitoring({
      estimate: 0.6, maximumInformation: 25, primaryMethod: "mixture_msprt",
    }), 25);
    expect(result.mixture?.logEValue).toBeCloseTo(2.6978748, 6);
    expect(result.mixture?.confidenceSequence.lower).toBeCloseTo(-0.020307779365522527, 10);
    expect(result.mixture?.direction).toBe("none");
    expect(evaluatePilotMonitoring(monitoring({ estimate: -0.7 }), 25).mixture?.direction).toBe("negative");
  });

  it("refuses a repeated or out-of-order information look", () => {
    for (const previousInformation of [[25, 25], [30, 25], [50]]) {
      expect(evaluatePilotMonitoring(monitoring({ previousInformation }), 50)).toMatchObject({
        status: "display_only", reason: "invalid_monitoring_plan", obrienFleming: null, mixture: null,
      });
    }
  });
});

describe("pilot adjudication", () => {
  const cohortObservations = crossover.flatMap(student => [student.period1!, student.period2!].map(outcome => ({
    studentId: student.studentId, outcome,
  })));
  const evidence = {
    observations: cohortObservations, crossover,
    monitoring: { ...monitoring({ maximumInformation: 10 }), contrast: "crossover" as const },
  };

  it("fires the delayed veto before a detected short-term benefit", () => {
    expect(buildPilotStatistics({ ...evidence, delayedTransfer: delayed(0, 0.2) }).conclusion)
      .toBe("short_term_benefit_detected");
    expect(buildPilotStatistics({ ...evidence, delayedTransfer: delayed(-0.2, 0.2) }).conclusion)
      .toBe("vetoed_by_delayed_transfer");
    expect(buildPilotStatistics(evidence).conclusion).toBe("insufficient_delayed_evidence");
    expect(buildPilotStatistics({ ...evidence, crossover: [], delayedTransfer: delayed(0, 0.2) }).conclusion)
      .toBe("insufficient_evidence");
  });

  it("excludes unenrolled and incomplete students from contrast sequential information", () => {
    const modestCrossover = [
      ...students("AB", [[1.85, 1.15], [3.85, 3.15]]),
      ...students("BA", [[1.15, 1.85], [3.15, 3.85]]),
    ];
    const contrastRows = modestCrossover.flatMap(({ studentId }) => [0, 2].map(outcome => ({ studentId, outcome })));
    const baseline = buildPilotStatistics({
      observations: contrastRows,
      crossover: modestCrossover,
      delayedTransfer: delayed(0, 0.3),
      monitoring: { ...monitoring({ maximumInformation: 20 }), contrast: "crossover" },
    });
    expect(baseline.conclusion).toBe("insufficient_evidence");
    expect(baseline.monitoring).toMatchObject({
      status: "monitoring", informationFraction: 0.4,
      obrienFleming: { direction: "none" }, mixture: { direction: "none" },
    });

    const unenrolledRows = Array.from({ length: 8 }, (_, index) => (
      [0, 2].map(outcome => ({ studentId: `unenrolled-${index}`, outcome }))
    )).flat();
    const withUnenrolledAndDropout = buildPilotStatistics({
      observations: [...contrastRows, ...unenrolledRows, { studentId: "AB-dropout", outcome: 0 }, { studentId: "AB-dropout", outcome: 2 }],
      crossover: [...modestCrossover, { studentId: "AB-dropout", sequence: "AB", period1: 9, period2: null }],
      delayedTransfer: delayed(0, 0.3),
      monitoring: { ...monitoring({ maximumInformation: 20 }), contrast: "crossover" },
    });
    expect(withUnenrolledAndDropout.clustering.students).toBe(13);
    expect(withUnenrolledAndDropout.monitoring).toEqual(baseline.monitoring);
    expect(withUnenrolledAndDropout.conclusion).toBe("insufficient_evidence");
  });

  it("computes period-one fallback information strictly from valid period-one randomized students", () => {
    const fallbackCohort = [
      ...students("AB", [[8, 2], [10, 2], [15, null]]),
      ...students("BA", [[1, 1], [3, 1], [0, null], [null, 9]]),
    ];
    const period1ParticipantIds = fallbackCohort.filter(row => row.period1 !== null).map(row => row.studentId);
    const participantRows = period1ParticipantIds.flatMap(studentId => [0, 2].map(outcome => ({ studentId, outcome })));
    const result = buildPilotStatistics({
      observations: [
        ...participantRows,
        { studentId: "BA-3", outcome: 0 }, { studentId: "BA-3", outcome: 2 },
        { studentId: "outsider", outcome: 0 }, { studentId: "outsider", outcome: 2 },
      ],
      crossover: fallbackCohort,
      delayedTransfer: delayed(0, 0.3),
      monitoring: { ...monitoring({ maximumInformation: 24 }), contrast: "period1" },
    });
    expect(result.crossover.status).toBe("carryover_detected_period1_fallback");
    expect(result.monitoring.informationFraction).toBeCloseTo(0.5, 12);
    expect(buildPilotStatistics({
      observations: participantRows.filter(row => row.studentId !== "AB-2"),
      crossover: fallbackCohort,
      delayedTransfer: delayed(0, 0.3),
      monitoring: { ...monitoring({ maximumInformation: 24 }), contrast: "period1" },
    }).monitoring).toMatchObject({ status: "display_only", reason: "insufficient_information" });
  });

  it("declines to monitor when the estimated contrast differs from the preplanned contrast", () => {
    const result = buildPilotStatistics({
      ...evidence, delayedTransfer: delayed(0, 0.2),
      monitoring: { ...evidence.monitoring, contrast: "period1" },
    });
    expect(result.conclusion).toBe("insufficient_evidence");
    expect(result.monitoring.status).toBe("display_only");
  });

  it("publishes the delayed veto as the report conclusion", () => {
    expect(buildMeasurementReport([], undefined, { pilot: { ...evidence, delayedTransfer: delayed(-0.2, 0.2) } }))
      .toMatchObject({ conclusion: "vetoed_by_delayed_transfer" });
  });

  it("keeps default and v1-exported reports free of pilot keys unless pilot analysis is requested", () => {
    const legacyReport = buildMeasurementReport([], undefined, { studentId: "learner-1" });
    expect("pilot" in legacyReport).toBe(false);
    expect(measurementExportSchema.parse({
      trial: null, attempts: [], nextDueAt: null, report: legacyReport,
      format: "aistudy-measurement-v1", exportedAt: "2026-10-16T00:00:00.000Z", limitations: [],
    }).report).toEqual(legacyReport);
    expect(buildMeasurementReport([], undefined, { pilot: {} })).toMatchObject({
      conclusion: "insufficient_evidence",
      pilot: {
        conclusion: "insufficient_delayed_evidence",
        clustering: { status: "insufficient_clusters", students: 0 },
        crossover: { status: "insufficient_evidence", estimate: null },
        monitoring: { status: "display_only", informationFraction: null },
      },
    });
  });
});
