import { Button } from "../../../components/ui/Button";

function formatDueDate(iso) {
  return new Date(iso).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

// Card action, from the same attemptsUsed/dueDate rules the page derives tabs
// with: Completed shows Retake only while attempts remain and the quiz is not
// past due ("Closed" wins over "No attempts left" when both apply); a missed
// quiz shows its label; everything else is Start. Start/Retake are inert
// until the dashboard is wired to the attempt flow.
function QuizCardAction({ quiz, now }) {
  const pastDue = new Date(quiz.dueDate) <= now;

  if (quiz.attemptsUsed > 0) {
    if (pastDue) {
      return <StatusLabel label="Closed" />;
    }
    if (quiz.attemptsUsed >= quiz.maxAttempts) {
      return <StatusLabel label="No attempts left" />;
    }
    return (
      <Button variant="primary" className="w-full py-2 text-sm" onClick={() => {}}>
        Retake
      </Button>
    );
  }

  if (pastDue) {
    return <StatusLabel label="Missed" />;
  }

  return (
    <Button variant="primary" className="w-full py-2 text-sm" onClick={() => {}}>
      Start
    </Button>
  );
}

function StatusLabel({ label }) {
  return (
    <span className="block w-full rounded-md bg-muted/10 px-2 py-2 text-center text-xs font-semibold text-muted">
      {label}
    </span>
  );
}

export function StudentQuizCard({ quiz, now }) {
  const completed = quiz.attemptsUsed > 0;

  return (
    <div className="flex h-full flex-col rounded-lg bg-surface border border-muted/20 p-4">
      <p className="font-display text-base font-semibold text-inkondark">{quiz.title}</p>
      <p className="text-xs text-muted mt-1">
        {quiz.className} · {quiz.subject} · {quiz.teacherName}
      </p>
      <p className="text-xs text-muted mt-0.5">
        {`Due ${formatDueDate(quiz.dueDate)} · ${quiz.questionCount} questions · ${quiz.attemptsUsed}/${quiz.maxAttempts} attempts`}
      </p>
      {completed && (
        <p className="text-xs text-muted mt-0.5">
          {`Best score: ${quiz.score}% (${quiz.rawScore}/${quiz.maxPossibleScore})`}
        </p>
      )}
      <div className="mt-auto pt-4">
        <QuizCardAction quiz={quiz} now={now} />
      </div>
    </div>
  );
}
