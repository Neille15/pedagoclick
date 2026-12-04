import { useParams, useSearchParams } from "react-router-dom";
import { BackLink, Feedback } from "../components/UiControls.jsx";
import ReportContent from "../features/reports/ReportContent.jsx";
import { reportPath } from "../features/reports/reportPath.js";
import { useApi } from "../hooks/useApi.js";

export default function StudentReportPage({ token }) {
  const { studentNumber } = useParams();
  const [params] = useSearchParams();
  const yearId = params.get("yearId");
  const report = useApi(yearId ? reportPath(studentNumber, yearId) : null, token);
  return <>
    <div className="actions no-print mb-4">
      <BackLink to={{ pathname: "/reports", search: params.toString() }}>Back to report cards</BackLink>
      {report.data && <button onClick={() => window.print()}>Print report</button>}
    </div>
    {!yearId && <p role="alert">Choose a student from the advisory roster first.</p>}
    <Feedback state={report} />
    {report.data && <ReportContent data={report.data} />}
  </>;
}
