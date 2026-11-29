import { createRoot } from "react-dom/client";
import { t } from "../i18n/t";

const root = document.getElementById("root");
if (root) createRoot(root).render(<p>{t("app.name")}</p>);
