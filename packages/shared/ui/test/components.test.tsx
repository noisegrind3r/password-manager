import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { userEvent as realUser } from "vitest/browser";
import {
  Button,
  Checkbox,
  ConfirmDialog,
  Dialog,
  Menu,
  MenuContent,
  MenuItem,
  MenuTrigger,
  PasswordField,
  TextField,
  ToastProvider,
  useToast,
} from "../src/index";

afterEach(cleanup);

function DialogHarness({ onClosed }: { onClosed: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>Открыть</Button>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) onClosed();
        }}
        title="Заголовок"
        description="Описание"
      >
        <Button onClick={() => setOpen(false)}>Закрыть</Button>
      </Dialog>
    </>
  );
}

function Harness({ onOpenChange }: { onOpenChange: (open: boolean) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>Открыть</Button>
      <ConfirmDialog
        open={open}
        onOpenChange={(next) => {
          onOpenChange(next);
          setOpen(next);
        }}
        title="Вопрос"
        confirmLabel="Да"
        cancelLabel="Отмена"
        onConfirm={() => {}}
      />
    </>
  );
}

describe("Dialog", () => {
  test("opens as a modal with a name, closes on Escape and returns focus", async () => {
    const user = userEvent.setup();
    const onClosed = vi.fn();
    render(<DialogHarness onClosed={onClosed} />);
    const trigger = screen.getByRole("button", { name: "Открыть" });
    await user.click(trigger);
    const dialog = screen.getByRole("dialog", { name: "Заголовок" });
    expect(dialog).toHaveProperty("open", true);
    expect(screen.getByText("Описание")).toBeTruthy();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(onClosed).toHaveBeenCalled());
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  test("Escape, Cancel and a controlled close each call onOpenChange(false) exactly once", async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    render(<Harness onOpenChange={onOpenChange} />);
    const trigger = screen.getByRole("button", { name: "Открыть" });
    for (const close of [
      () => user.keyboard("{Escape}"),
      () => user.click(screen.getByRole("button", { name: "Отмена" })),
      () => user.click(screen.getByRole("button", { name: "Да" })),
    ]) {
      onOpenChange.mockClear();
      await user.click(trigger);
      await close();
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(onOpenChange).toHaveBeenCalledTimes(1);
      expect(onOpenChange).toHaveBeenCalledWith(false);
    }
  });

  test("a real Escape key press calls onOpenChange(false) exactly once", async () => {
    const onOpenChange = vi.fn();
    render(<Dialog open onOpenChange={onOpenChange} title="Заголовок" />);
    await realUser.keyboard("{Escape}");
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(onOpenChange).toHaveBeenCalledTimes(1);
  });

  test("ConfirmDialog stays open when onConfirm throws", async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    render(
      <ConfirmDialog
        open
        onOpenChange={onOpenChange}
        title="Удалить?"
        confirmLabel="Удалить"
        cancelLabel="Отмена"
        danger
        onConfirm={async () => {
          throw new Error("nope");
        }}
      />,
    );
    const confirm = screen.getByRole("button", { name: "Удалить" });
    await user.click(confirm);
    await waitFor(() => expect(confirm.getAttribute("aria-busy")).toBeNull());
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog", { name: "Удалить?" })).toHaveProperty("open", true);
  });

  test("ConfirmDialog stays open when the native dialog is closed while busy", async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    let finish: () => void = () => {};
    render(
      <ConfirmDialog
        open
        onOpenChange={onOpenChange}
        title="Вопрос"
        confirmLabel="Да"
        cancelLabel="Отмена"
        onConfirm={() => new Promise<void>((resolve) => (finish = resolve))}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Да" }));
    const dialog = document.querySelector("dialog");
    dialog?.close();
    await waitFor(() => expect(dialog?.open).toBe(true));
    expect(onOpenChange).not.toHaveBeenCalled();
    finish();
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });

  test("ConfirmDialog disables the confirm button when confirmDisabled", () => {
    const onConfirm = vi.fn();
    render(
      <ConfirmDialog
        open
        onOpenChange={() => {}}
        title="Удалить?"
        confirmLabel="Удалить"
        cancelLabel="Отмена"
        confirmDisabled
        onConfirm={onConfirm}
      />,
    );
    expect(screen.getByRole("button", { name: "Удалить" })).toHaveProperty("disabled", true);
  });

  test("ConfirmDialog ignores close requests while the confirm is running", async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    let finish: () => void = () => {};
    render(
      <ConfirmDialog
        open
        onOpenChange={onOpenChange}
        title="Удалить?"
        confirmLabel="Удалить"
        cancelLabel="Отмена"
        onConfirm={() => new Promise<void>((resolve) => (finish = resolve))}
      />,
    );
    const confirm = screen.getByRole("button", { name: "Удалить" });
    await user.click(confirm);
    await waitFor(() => expect(confirm.getAttribute("aria-busy")).toBe("true"));
    await user.keyboard("{Escape}");
    expect(onOpenChange).not.toHaveBeenCalled();
    finish();
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledTimes(1));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});

describe("fields", () => {
  test("TextField links its label, description and error", () => {
    render(<TextField label="Email" description="Подсказка" error="Ошибка" defaultValue="" />);
    const input = screen.getByLabelText("Email");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    const describedBy = input.getAttribute("aria-describedby") ?? "";
    expect(describedBy.split(" ")).toHaveLength(2);
    expect(screen.getByRole("alert").textContent).toBe("Ошибка");
  });

  test("PasswordField toggles visibility with labelled buttons", async () => {
    const user = userEvent.setup();
    render(
      <PasswordField label="Пароль" showLabel="Показать" hideLabel="Скрыть" defaultValue="x" />,
    );
    const input = screen.getByLabelText("Пароль", { selector: "input" });
    expect(input.getAttribute("type")).toBe("password");
    await user.click(screen.getByRole("button", { name: "Показать" }));
    expect(input.getAttribute("type")).toBe("text");
    await user.click(screen.getByRole("button", { name: "Скрыть" }));
    expect(input.getAttribute("type")).toBe("password");
  });

  test("Checkbox toggles from its label", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Checkbox label="Согласен" checked={false} onCheckedChange={onChange} />);
    await user.click(screen.getByText("Согласен"));
    expect(onChange).toHaveBeenCalledWith(true);
  });
});

function Pusher() {
  const toast = useToast();
  return <Button onClick={() => toast("Готово", "success")}>Тост</Button>;
}

describe("Menu and toasts", () => {
  test("a menu item fires onSelect", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(
      <Menu>
        <MenuTrigger asChild>
          <Button>Меню</Button>
        </MenuTrigger>
        <MenuContent>
          <MenuItem onSelect={onSelect}>Пункт</MenuItem>
        </MenuContent>
      </Menu>,
    );
    await user.click(screen.getByRole("button", { name: "Меню" }));
    await user.click(await screen.findByRole("menuitem", { name: "Пункт" }));
    expect(onSelect).toHaveBeenCalled();
  });

  test("useToast shows a message", async () => {
    const user = userEvent.setup();
    render(
      <ToastProvider label="Уведомления">
        <Pusher />
      </ToastProvider>,
    );
    await user.click(screen.getByRole("button", { name: "Тост" }));
    expect((await screen.findAllByText("Готово")).length).toBeGreaterThan(0);
  });
});
