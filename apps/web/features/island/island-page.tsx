import type { Locale } from '../../i18n/config';
import { studentId } from '../practice/student-id';
import { IslandView } from './island-view';

/** On the server, because only there the page knows whose reviews this device holds. */
export async function IslandPage({ locale }: { locale: Locale }) {
  return <IslandView locale={locale} owner={await studentId()} />;
}
