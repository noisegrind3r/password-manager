import { Button } from "@pm/ui";
import { t } from "../i18n/t";

export function SetupNeeded() {
  return (
    <section className="flex flex-col gap-4 p-4">
      <h1 className="font-semibold text-lg">{t("setup.title")}</h1>
      <Button variant="primary" onClick={() => void chrome.runtime.openOptionsPage()}>
        {t("setup.open")}
      </Button>
    </section>
  );
}
