import { z } from 'zod';

const multipleChoiceSchema = z
  .object({
    canCreateQuiz: z.boolean(),
    reason: z.string().nullable(),
    questions: z
      .array(
        z.object({
          question_text: z.string(),
          correct_answer_text: z.string(),
          option_a: z.string(),
          option_b: z.string(),
          option_c: z.string(),
          option_d: z.string(),
          correct_answer: z.enum(['a', 'A', 'b', 'B', 'c', 'C', 'd', 'D']),
        }),
      )
      .nullable(),
  })
  .strip();

const trueFalseSchema = z
  .object({
    canCreateQuiz: z.boolean(),
    reason: z.string().nullable(),
    questions: z
      .array(
        z.object({
          question_text: z.string(),
          correct_answer: z.enum(['true', 'false']),
        }),
      )
      .nullable(),
  })
  .strip();

const shortAnswerSchema = z
  .object({
    canCreateQuiz: z.boolean(),
    reason: z.string().nullable(),
    questions: z
      .array(
        z.object({
          question_text: z.string(),
          correct_answer: z.string(),
        }),
      )
      .nullable(),
  })
  .strip();

export const schemaProvider = (questionType: string) => {
  let schema;

  switch (questionType) {
    case 'multiple-choice':
      schema = multipleChoiceSchema;
      break;
    case 'true-false':
      schema = trueFalseSchema;
      break;
    default:
      schema = shortAnswerSchema;
  }

  return schema;
};
