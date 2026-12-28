import type { ReactNode } from 'react';
import 'katex/dist/katex.min.css';
import '../../../../features/exams/exams.css';
import '../../../../features/exercises/exercises.css';
import '../../../../features/lessons/lessons.css';
import '../../../../features/notes/notes.css';
import '../../../../features/search/search.css';
import '@qmath/render/widgets.css';

export default function CoursesLayout({ children }: { children: ReactNode }) {
  return children;
}
