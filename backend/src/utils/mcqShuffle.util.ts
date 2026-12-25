export interface mcq {
  question_text: string;
  correct_answer_text: string;
  option_a: string;
  option_b: string;
  option_c: string;
  option_d: string;
  correct_answer: string;
}

export function shuffle(questions: mcq[]) {
  return questions.map((q) => {
    const options = [q.option_a, q.option_b, q.option_c, q.option_d];

    if (options.filter((o) => o === q.correct_answer_text).length !== 1) {
      console.error('correct_answer_text must match exactly one option');
      throw new Error(
        'Something went wrong with the shuffler. Please try again.',
      );
    }

    // Fisher-Yates shuffle
    for (let i = options.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const current = options[i];
      const other = options[j];
      if (current === undefined || other === undefined) continue;
      [options[i], options[j]] = [other, current];
    }

    const letters = ['a', 'b', 'c', 'd'];
    const correctAnswerIndex = options.indexOf(q.correct_answer_text);
    const correctAnswer = letters[correctAnswerIndex];
    if (correctAnswer === undefined) {
      throw new Error(
        'Something went wrong with the shuffler. Please try again.',
      );
    }

    return {
      question_text: q.question_text,
      option_a: options[0]!,
      option_b: options[1]!,
      option_c: options[2]!,
      option_d: options[3]!,
      correct_answer: correctAnswer,
    };
  });
}
