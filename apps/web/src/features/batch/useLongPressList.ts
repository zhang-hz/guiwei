/**
 * 列表长按进入多选的手势钩子（触摸/触控笔）。
 *
 * 用途：移动端没有 Shift/⌘，长按行进入多选并选中该行；桌面鼠标不启用长按，
 * 避免与 Shift 范围/⌘ 追加的桌面语义冲突。
 *
 * 边界：只识别带 `data-item-id` 的行；按压在行内按钮上时不触发；
 * 指针移动超过阈值（滚动意图）取消计时；长按触发后返回的标记供随后的 click 抑制重复切换。
 */
import { useCallback, useEffect, useRef } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";

/** 长按判定时长（毫秒）；短于该值的按压不进入多选。 */
export const LONG_PRESS_MS = 500;

/** 取消长按的位移阈值（像素）：超过视为滚动而不是按压。 */
const MOVE_CANCEL_PX = 10;

/** 绑定到列表容器的 pointer 事件；`longPressFired` 在读 click 时用于抑制重复切换。 */
export interface LongPressListHandlers {
  onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
  onPointerUp: () => void;
  onPointerLeave: () => void;
  onPointerCancel: () => void;
  onPointerMove: (event: ReactPointerEvent<HTMLElement>) => void;
}

/** 创建列表长按处理器。 */
export function useLongPressList(
  onLongPress: (id: string) => void,
  delay: number = LONG_PRESS_MS,
): { handlers: LongPressListHandlers; longPressFired: { current: boolean } } {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const origin = useRef<{ x: number; y: number } | null>(null);
  const longPressFired = useRef(false);

  const clear = useCallback(() => {
    if (timer.current !== null) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    origin.current = null;
  }, []);

  useEffect(() => clear, [clear]);

  const onPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      // 桌面鼠标交给 Shift 范围/⌘ 追加；触摸与触控笔才启用长按。
      if (event.pointerType === "mouse") return;
      const target = event.target as HTMLElement | null;
      if (!target || target.closest("button, input, textarea, select, label")) return;
      const row = target.closest<HTMLElement>("[data-item-id]");
      const id = row?.dataset.itemId;
      if (!id) return;
      clear();
      longPressFired.current = false;
      origin.current = { x: event.clientX, y: event.clientY };
      timer.current = setTimeout(() => {
        timer.current = null;
        longPressFired.current = true;
        onLongPress(id);
      }, delay);
    },
    [clear, delay, onLongPress],
  );

  const onPointerMove = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      const start = origin.current;
      if (!start) return;
      if (Math.abs(event.clientX - start.x) > MOVE_CANCEL_PX || Math.abs(event.clientY - start.y) > MOVE_CANCEL_PX) {
        clear();
      }
    },
    [clear],
  );

  return {
    handlers: {
      onPointerDown,
      onPointerUp: clear,
      onPointerLeave: clear,
      onPointerCancel: clear,
      onPointerMove,
    },
    longPressFired,
  };
}
