import { t } from "../../i18n/t";
import { ImportCard } from "./ImportCard";

export function TransferPage() {
  return (
    <div className="flex flex-col gap-6 p-6">
      <h1 className="font-semibold text-2xl">{t("transfer.title")}</h1>
      <section aria-labelledby="transfer-import" className="flex flex-col gap-4">
        <h2 id="transfer-import" className="font-medium text-lg">
          {t("transfer.import.title")}
        </h2>
        <ImportCard />
      </section>
    </div>
  );
}
