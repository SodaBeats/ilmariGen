// Tests for the per-criterion rubric grading service added to
// gradeReasoning.ts (part 2, Phase 1): points formula + zero gate, strict
// LLM-output validation, batching/fallback/retry behavior, and the
// temperature-1 structured-output call shape. chatCompletion is mocked at
// the aiClient module boundary (dynamic imports after mock registration,
// same pattern as the integration suites).

import { jest } from '@jest/globals';
import type {
  ChatCompletionOptions,
  ChatCompletionResponse,
} from '../../lib/aiClient.js';
import type { RubricCriterion } from '../../types/gradingType.js';

const chatCompletionMock =
  jest.fn<
    (options: ChatCompletionOptions) => Promise<ChatCompletionResponse>
  >();

jest.unstable_mockModule('../../lib/aiClient.js', () => ({
  chatCompletion: chatCompletionMock,
  AiHttpError: class AiHttpError extends Error {
    constructor(
      public readonly status: number,
      message: string,
    ) {
      super(message);
      this.name = 'AiHttpError';
    }
  },
}));

const { AiHttpError } = await import('../../lib/aiClient.js');
const {
  buildRubricGradingSystemPrompt,
  computeManualRubricOutcome,
  computeRubricPoints,
  gradeRubricAnswers,
  parseRubricBatchResults,
} = await import('../../services/gradeReasoning.js');
import type { ScoreableRubricQuestion } from '../../services/gradeReasoning.js';

const RUBRIC: RubricCriterion[] = [
  { id: 'c1', name: 'Accuracy', description: 'Factually correct.', weight: 60 },
  { id: 'c2', name: 'Reasoning', description: 'Explains why.', weight: 40 },
];

const makeQuestion = (
  id: number,
  overrides: Partial<ScoreableRubricQuestion> = {},
): ScoreableRubricQuestion => ({
  id,
  correctAnswer: 'Paris',
  questionType: 'short-answer',
  questionText: `Question ${id}?`,
  maxPoints: 10,
  rubric: RUBRIC,
  ...overrides,
});

const completionWith = (content: unknown): ChatCompletionResponse => ({
  choices: [
    {
      message: {
        content: typeof content === 'string' ? content : JSON.stringify(content),
      },
    },
  ],
  usage: { total_tokens: 42 },
});

type GradingPayloadItem = {
  questionId: number;
  rubric: Array<{ id: string }>;
};

/** Parses the <Grading> payload out of a captured chatCompletion call. */
const payloadOfCall = (callIndex: number): GradingPayloadItem[] => {
  const options = chatCompletionMock.mock.calls[callIndex]?.[0];
  const content = options?.messages[1]?.content ?? '';
  const json = content.replace(/^<Grading>/, '').replace(/<\/Grading>$/, '');
  return JSON.parse(json) as GradingPayloadItem[];
};

/** Dynamic mock: every criterion complete, whatever was asked. */
const completeAllMock = () => {
  chatCompletionMock.mockImplementation(async (options) => {
    const items = payloadOfCall(chatCompletionMock.mock.calls.length - 1);
    void options;
    return completionWith({
      results: items.map((item) => ({
        questionId: item.questionId,
        criteria: item.rubric.map((criterion) => ({
          criterion_id: criterion.id,
          level: 'complete',
          reason: 'Fully met.',
        })),
      })),
    });
  });
};

beforeEach(() => {
  chatCompletionMock.mockReset();
});

describe('computeRubricPoints', () => {
  const grades = (levels: Record<string, string>) =>
    Object.fromEntries(
      Object.entries(levels).map(([id, level]) => [
        id,
        { criterion_id: id, level: level as never, reason: 'r' },
      ]),
    );

  it('computes weighted decimal points (60 complete + 40 partly_wrong at max 10 → 7.6)', () => {
    expect(
      computeRubricPoints(10, RUBRIC, grades({ c1: 'complete', c2: 'partly_wrong' })),
    ).toBe(7.6);
  });

  it('rounds half-up to 2 decimals via integer arithmetic (2.595 → 2.6)', () => {
    const rubric: RubricCriterion[] = [
      { id: 'c1', name: 'A', description: 'a', weight: 33 },
      { id: 'c2', name: 'B', description: 'b', weight: 33 },
      { id: 'c3', name: 'C', description: 'c', weight: 34 },
    ];
    // Σ(weight×level) = 33×9 + 33×10 + 34×7 = 865; 3 × 865 / 1000 = 2.595.
    expect(
      computeRubricPoints(
        3,
        rubric,
        grades({ c1: 'minor_gaps', c2: 'complete', c3: 'correct_but_lacking' }),
      ),
    ).toBe(2.6);
  });

  it('applies the positional zero gate when rubric[0] is unrelated', () => {
    expect(
      computeRubricPoints(10, RUBRIC, grades({ c1: 'unrelated', c2: 'complete' })),
    ).toBe(0);
    // Second criterion unrelated does NOT gate.
    expect(
      computeRubricPoints(10, RUBRIC, grades({ c1: 'complete', c2: 'unrelated' })),
    ).toBe(6);
  });
});

describe('computeManualRubricOutcome', () => {
  const ordered = [
    { id: 'c1', name: 'Accuracy', weight: 60 },
    { id: 'c2', name: 'Reasoning', weight: 40 },
  ];

  it('recomputes weighted points, trims reasons, and derives remarks from below-complete criteria', () => {
    const outcome = computeManualRubricOutcome(
      ordered,
      {
        c1: { level: 'complete', reason: '  Fully met.  ' },
        c2: { level: 'partly_wrong', reason: ' Thin explanation. ' },
      },
      10,
    );

    expect(outcome).toEqual({
      points: 7.6,
      criteriaResults: [
        { criterion_id: 'c1', name: 'Accuracy', weight: 60, level: 'complete', reason: 'Fully met.' },
        { criterion_id: 'c2', name: 'Reasoning', weight: 40, level: 'partly_wrong', reason: 'Thin explanation.' },
      ],
      remarks: 'Thin explanation.',
      isCorrect: true,
    });
  });

  it('keeps authoritative order regardless of submitted map order', () => {
    const outcome = computeManualRubricOutcome(
      ordered,
      {
        c2: { level: 'complete', reason: 'Done.' },
        c1: { level: 'complete', reason: 'Done.' },
      },
      10,
    );

    expect(outcome.criteriaResults.map((r) => r.criterion_id)).toEqual(['c1', 'c2']);
    expect(outcome.points).toBe(10);
    expect(outcome.remarks).toBeNull();
  });

  it('applies the positional zero gate when the first criterion is unrelated', () => {
    const outcome = computeManualRubricOutcome(
      ordered,
      {
        c1: { level: 'unrelated', reason: 'Off topic.' },
        c2: { level: 'complete', reason: 'Fully met.' },
      },
      10,
    );

    expect(outcome.points).toBe(0);
    expect(outcome.isCorrect).toBe(false);
    expect(outcome.remarks).toBe('Off topic.');
  });

  it('skips blank reasons in remarks (blank reasons are allowed for manual grades)', () => {
    const outcome = computeManualRubricOutcome(
      ordered,
      {
        c1: { level: 'complete', reason: '' },
        c2: { level: 'minor_gaps', reason: '   ' },
      },
      10,
    );

    expect(outcome.points).toBe(9.6);
    expect(outcome.remarks).toBeNull();
    expect(outcome.criteriaResults.map((r) => r.reason)).toEqual(['', '']);
  });

  it('isCorrect boundary: exactly 70% counts, below 70% does not', () => {
    const single = [{ id: 'c1', name: 'Accuracy', weight: 100 }];

    expect(
      computeManualRubricOutcome(single, { c1: { level: 'correct_but_lacking', reason: '' } }, 10).isCorrect,
    ).toBe(true); // 7.0 of 10
    expect(
      computeManualRubricOutcome(single, { c1: { level: 'partly_wrong', reason: '' } }, 10).isCorrect,
    ).toBe(false); // 4.0 of 10
  });

  it('throws when a criterion grade is missing', () => {
    expect(() =>
      computeManualRubricOutcome(ordered, { c1: { level: 'complete', reason: 'x' } }, 10),
    ).toThrow('Missing criterion grade: c2');
  });
});

describe('parseRubricBatchResults', () => {
  const question = makeQuestion(11);

  const validResult = (overrides: Record<string, unknown> = {}) => ({
    results: [
      {
        questionId: '11',
        criteria: [
          { criterion_id: 'c1', level: 'complete', reason: 'Fully met.' },
          { criterion_id: 'c2', level: 'partly_wrong', reason: 'Thin explanation.' },
        ],
        ...overrides,
      },
    ],
  });

  it('accepts valid output, copies name/weight from the rubric, derives remarks/isCorrect', () => {
    const outcomes = parseRubricBatchResults(validResult(), [question]);

    expect(outcomes['11']).toEqual({
      points: 7.6,
      criteriaResults: [
        {
          criterion_id: 'c1',
          name: 'Accuracy',
          weight: 60,
          level: 'complete',
          reason: 'Fully met.',
        },
        {
          criterion_id: 'c2',
          name: 'Reasoning',
          weight: 40,
          level: 'partly_wrong',
          reason: 'Thin explanation.',
        },
      ],
      remarks: 'Thin explanation.',
      isCorrect: true,
    });
  });

  it('remarks is null when every criterion is complete', () => {
    const outcomes = parseRubricBatchResults(
      {
        results: [
          {
            questionId: 11,
            criteria: [
              { criterion_id: 'c1', level: 'complete', reason: 'Met.' },
              { criterion_id: 'c2', level: 'complete', reason: 'Met.' },
            ],
          },
        ],
      },
      [question],
    );
    expect(outcomes['11']?.remarks).toBeNull();
    expect(outcomes['11']?.points).toBe(10);
  });

  it('isCorrect boundary: exactly 70% counts, below does not', () => {
    const at70 = parseRubricBatchResults(
      {
        results: [
          {
            questionId: '11',
            criteria: [
              { criterion_id: 'c1', level: 'minor_gaps', reason: 'Minor miss.' },
              { criterion_id: 'c2', level: 'partly_wrong', reason: 'Thin.' },
            ],
          },
        ],
      },
      [question],
    );
    expect(at70['11']?.points).toBe(7);
    expect(at70['11']?.isCorrect).toBe(true);

    const below = parseRubricBatchResults(
      {
        results: [
          {
            questionId: '11',
            criteria: [
              { criterion_id: 'c1', level: 'complete', reason: 'Met.' },
              { criterion_id: 'c2', level: 'unrelated', reason: 'Missing.' },
            ],
          },
        ],
      },
      [question],
    );
    expect(below['11']?.points).toBe(6);
    expect(below['11']?.isCorrect).toBe(false);
  });

  it('rejects missing, duplicate, and unknown question ids', () => {
    expect(() =>
      parseRubricBatchResults({ results: [] }, [question]),
    ).toThrow(/invalid or duplicate question IDs/);
    expect(() =>
      parseRubricBatchResults(
        { results: [...validResult().results, ...validResult().results] },
        [question],
      ),
    ).toThrow(/invalid or duplicate question IDs/);
    expect(() =>
      parseRubricBatchResults(
        { results: [{ ...validResult().results[0], questionId: '99' }] },
        [question],
      ),
    ).toThrow(/invalid or duplicate question IDs/);
  });

  it('rejects missing, duplicate, and unknown criterion ids', () => {
    const withCriteria = (criteria: unknown[]) => ({
      results: [{ questionId: '11', criteria }],
    });
    const good = [
      { criterion_id: 'c1', level: 'complete', reason: 'Met.' },
      { criterion_id: 'c2', level: 'complete', reason: 'Met.' },
    ];

    expect(() =>
      parseRubricBatchResults(withCriteria([good[0]]), [question]),
    ).toThrow(/invalid or duplicate criterion IDs/);
    expect(() =>
      parseRubricBatchResults(withCriteria([good[0], good[0]]), [question]),
    ).toThrow(/invalid or duplicate criterion IDs/);
    expect(() =>
      parseRubricBatchResults(
        withCriteria([good[0], { ...good[1], criterion_id: 'c9' }]),
        [question],
      ),
    ).toThrow(/invalid or duplicate criterion IDs/);
  });

  it('rejects invalid levels and blank reasons as unexpected format', () => {
    const withCriteria = (criteria: unknown[]) => ({
      results: [{ questionId: '11', criteria }],
    });

    expect(() =>
      parseRubricBatchResults(
        withCriteria([
          { criterion_id: 'c1', level: 'great', reason: 'Met.' },
          { criterion_id: 'c2', level: 'complete', reason: 'Met.' },
        ]),
        [question],
      ),
    ).toThrow(/unexpected format/);
    expect(() =>
      parseRubricBatchResults(
        withCriteria([
          { criterion_id: 'c1', level: 'complete', reason: '   ' },
          { criterion_id: 'c2', level: 'complete', reason: 'Met.' },
        ]),
        [question],
      ),
    ).toThrow(/unexpected format/);
  });

  it('accepts a bare array (json_object fallback shape)', () => {
    const outcomes = parseRubricBatchResults(validResult().results, [question]);
    expect(outcomes['11']?.points).toBe(7.6);
  });
});

describe('gradeRubricAnswers', () => {
  it('rejects mixed question types', async () => {
    await expect(
      gradeRubricAnswers(
        [
          makeQuestion(1),
          makeQuestion(2, {
            questionType: 'code-explain-open-ended-objective',
          }),
        ],
        { '1': 'a', '2': 'b' },
      ),
    ).rejects.toThrow(/single type/);
    expect(chatCompletionMock).not.toHaveBeenCalled();
  });

  it('reports every question as failed when answers is null, without calling the LLM', async () => {
    const result = await gradeRubricAnswers([makeQuestion(1), makeQuestion(2)], null);
    expect(result).toEqual({ results: {}, failures: ['1', '2'] });
    expect(chatCompletionMock).not.toHaveBeenCalled();
  });

  it('splits batches at 5 questions', async () => {
    completeAllMock();
    const questions = [1, 2, 3, 4, 5, 6].map((id) => makeQuestion(id));

    const { results, failures } = await gradeRubricAnswers(
      questions,
      Object.fromEntries(questions.map((q) => [q.id, 'Paris'])),
    );

    expect(failures).toEqual([]);
    expect(Object.keys(results)).toHaveLength(6);
    expect(chatCompletionMock).toHaveBeenCalledTimes(2);
    expect(payloadOfCall(0)).toHaveLength(5);
    expect(payloadOfCall(1)).toHaveLength(1);
  });

  it('calls with temperature 1 and a strict json_schema response format', async () => {
    completeAllMock();
    await gradeRubricAnswers([makeQuestion(1)], { '1': 'Paris' });

    const options = chatCompletionMock.mock.calls[0]?.[0];
    expect(options?.temperature).toBe(1);
    expect(options?.response_format?.type).toBe('json_schema');
    if (options?.response_format?.type === 'json_schema') {
      expect(options.response_format.json_schema.name).toBe('rubric_grading');
      expect(options.response_format.json_schema.strict).toBe(true);
      expect(options.response_format.json_schema.schema).toHaveProperty(
        'properties',
      );
    }
  });

  it('falls back to json_object when the provider rejects json_schema with 400', async () => {
    chatCompletionMock
      .mockRejectedValueOnce(new AiHttpError(400, 'unsupported format'))
      .mockResolvedValueOnce(
        completionWith({
          results: [
            {
              questionId: 1,
              criteria: [
                { criterion_id: 'c1', level: 'complete', reason: 'Met.' },
                { criterion_id: 'c2', level: 'complete', reason: 'Met.' },
              ],
            },
          ],
        }),
      );

    const { results, failures } = await gradeRubricAnswers([makeQuestion(1)], {
      '1': 'Paris',
    });

    expect(failures).toEqual([]);
    expect(results['1']?.points).toBe(10);
    const fallbackOptions = chatCompletionMock.mock.calls[1]?.[0];
    expect(fallbackOptions?.response_format).toEqual({ type: 'json_object' });
    expect(fallbackOptions?.temperature).toBe(1);
  });

  it('falls back per-question after a batch fails twice, isolating failures', async () => {
    chatCompletionMock.mockImplementation(async () => {
      const items = payloadOfCall(chatCompletionMock.mock.calls.length - 1);
      if (items.length > 1) {
        // Batch attempts: invalid output (missing criterion).
        return completionWith({
          results: items.map((item) => ({
            questionId: item.questionId,
            criteria: [
              { criterion_id: 'c1', level: 'complete', reason: 'Met.' },
            ],
          })),
        });
      }
      const item = items[0] as GradingPayloadItem;
      if (item.questionId === 2) {
        return completionWith({ results: [] });
      }
      return completionWith({
        results: [
          {
            questionId: item.questionId,
            criteria: item.rubric.map((criterion) => ({
              criterion_id: criterion.id,
              level: 'complete',
              reason: 'Met.',
            })),
          },
        ],
      });
    });

    const { results, failures } = await gradeRubricAnswers(
      [makeQuestion(1), makeQuestion(2)],
      { '1': 'Paris', '2': 'London' },
    );

    expect(results['1']).toBeDefined();
    expect(results['2']).toBeUndefined();
    expect(failures).toEqual(['2']);
    // batch attempt + batch retry + individual q1 + individual q2
    expect(chatCompletionMock).toHaveBeenCalledTimes(4);
  });

  it('reports failure instead of throwing when the provider is down', async () => {
    chatCompletionMock.mockRejectedValue(new Error('provider down'));

    const { results, failures } = await gradeRubricAnswers([makeQuestion(7)], {
      '7': 'Paris',
    });

    expect(results).toEqual({});
    expect(failures).toEqual(['7']);
    // batch attempt + batch retry + individual fallback
    expect(chatCompletionMock).toHaveBeenCalledTimes(3);
  });
});

describe('buildRubricGradingSystemPrompt', () => {
  it('defines every level with its score and keeps the security block', () => {
    const prompt = buildRubricGradingSystemPrompt();
    expect(prompt).toContain('# SECURITY');
    expect(prompt).toContain('unrelated (0)');
    expect(prompt).toContain('partly_wrong (4)');
    expect(prompt).toContain('correct_but_lacking (7)');
    expect(prompt).toContain('minor_gaps (9)');
    expect(prompt).toContain('complete (10)');
    expect(prompt).not.toContain('# TYPE-SPECIFIC INSTRUCTIONS');
  });

  it('inserts per-type instructions before # LEVELS', () => {
    const prompt = buildRubricGradingSystemPrompt('## short-answer\n- rule');
    expect(prompt).toContain('# TYPE-SPECIFIC INSTRUCTIONS');
    expect(prompt.indexOf('# TYPE-SPECIFIC INSTRUCTIONS')).toBeLessThan(
      prompt.indexOf('# LEVELS'),
    );
  });
});
