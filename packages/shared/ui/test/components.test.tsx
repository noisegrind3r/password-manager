import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, test, vi } from "vitest";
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
    await user.click(screen.getByRole("button", { name: "Удалить" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Удалить" })).toBeTruthy());
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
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
      <ToastProvider>
        <Pusher />
      </ToastProvider>,
    );
    await user.click(screen.getByRole("button", { name: "Тост" }));
    expect((await screen.findAllByText("Готово")).length).toBeGreaterThan(0);
  });
});
