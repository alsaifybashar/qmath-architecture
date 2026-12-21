import { legalPage } from '../../../features/legal/view';

const page = legalPage('terms');
export const generateMetadata = page.generateMetadata;
export default page.LegalPage;
