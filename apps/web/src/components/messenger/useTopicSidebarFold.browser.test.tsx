import { StrictMode, useRef } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import appCss from "../../index.css?inline";
import { render } from "../../../test/render";
import { Sidebar, SidebarInset, SidebarProvider, SidebarTrigger, useSidebar } from "../ui/sidebar";
import { TOPIC_MIN_MAIN_WIDTH } from "./topicSidebarFold";
import { useTopicSidebarFold } from "./useTopicSidebarFold";

const STORAGE_KEY = "chat_thread_sidebar_open";

/** The messenger's row as the page lays it out: the conversation, with a topic beside it. */
function Desk(props: { readonly topicOpen: boolean; readonly hidden?: boolean }) {
  const sidebar = useSidebar();
  const deskRef = useRef<HTMLDivElement>(null);
  useTopicSidebarFold({
    deskRef,
    topicVisible: props.topicOpen && props.hidden !== true,
    sidebar,
  });
  return (
    <SidebarInset className={props.hidden ? "hidden" : undefined}>
      <SidebarTrigger />
      <div className="mx-conv" ref={deskRef}>
        <div className="mx-conv-main" />
        {props.topicOpen ? <aside className="mx-drawer" data-kind="thread" /> : null}
      </div>
    </SidebarInset>
  );
}

/** The app's styles, an unsaved sidebar preference and a window too narrow for all three columns. */
async function useNarrowWindow() {
  const stack = new DisposableStack();
  const style = document.createElement("style");
  style.textContent = appCss;
  document.head.append(style);
  stack.defer(() => style.remove());
  stack.defer(() => window.localStorage.removeItem(STORAGE_KEY));
  window.localStorage.removeItem(STORAGE_KEY);
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  await page.viewport(1000, 800);
  stack.defer(() => page.viewport(viewport.width, viewport.height));
  return stack.move();
}

function space(topicOpen: boolean, hidden = false) {
  return (
    <SidebarProvider storageKey={STORAGE_KEY}>
      <Sidebar side="left" collapsible="offcanvas" />
      <Desk topicOpen={topicOpen} hidden={hidden} />
    </SidebarProvider>
  );
}

it("hides the sidebar while a topic leaves the conversation too little, and gives it back", async () => {
  using _window = await useNarrowWindow();
  await using screen = await render(space(false), { router: false });
  const sidebarState = () =>
    screen.container
      .querySelector<HTMLElement>('[data-slot="sidebar-wrapper"]')!
      .getAttribute("data-sidebar-state");
  const conversationWidth = () =>
    screen.container.querySelector<HTMLElement>(".mx-conv-main")!.clientWidth;
  expect(sidebarState()).toBe("expanded");

  // A window with room for both conversations keeps the sidebar.
  await page.viewport(1280, 800);
  await screen.rerender(space(true));
  expect(sidebarState()).toBe("expanded");
  await screen.rerender(space(false));
  await page.viewport(1000, 800);

  await screen.rerender(space(true));
  expect(sidebarState()).toBe("collapsed");
  expect(conversationWidth()).toBeGreaterThanOrEqual(TOPIC_MIN_MAIN_WIDTH);
  expect(window.localStorage.getItem(STORAGE_KEY)).toBeNull();

  await screen.rerender(space(false));
  expect(sidebarState()).toBe("expanded");

  // A sidebar the person brings back is theirs until the topic closes.
  await screen.rerender(space(true));
  expect(sidebarState()).toBe("collapsed");
  await userEvent.click(screen.getByRole("button", { name: "Toggle Sidebar" }));
  expect(sidebarState()).toBe("expanded");
  await screen.rerender(space(false));
  expect(sidebarState()).toBe("expanded");

  // A page the sessions view covers shows no topic to fold for.
  await screen.rerender(space(true));
  expect(sidebarState()).toBe("collapsed");
  await screen.rerender(space(true, true));
  expect(sidebarState()).toBe("expanded");
});

it("folds a page that mounts with its topic open under StrictMode, and unfolds it when the page unmounts", async () => {
  using _window = await useNarrowWindow();
  const shell = (deskMounted: boolean) => (
    <StrictMode>
      <SidebarProvider storageKey={STORAGE_KEY}>
        <Sidebar side="left" collapsible="offcanvas" />
        {deskMounted ? <Desk topicOpen /> : null}
      </SidebarProvider>
    </StrictMode>
  );
  await using screen = await render(shell(true), { router: false });
  const wrapper = screen.container.querySelector<HTMLElement>('[data-slot="sidebar-wrapper"]')!;
  expect(wrapper.getAttribute("data-sidebar-state")).toBe("collapsed");
  expect(window.localStorage.getItem(STORAGE_KEY)).toBeNull();

  await screen.rerender(shell(false));
  await vi.waitFor(() => expect(wrapper.getAttribute("data-sidebar-state")).toBe("expanded"));
});
