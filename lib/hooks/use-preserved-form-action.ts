"use client";

import {
  startTransition,
  useActionState,
  useCallback,
  type FormEvent,
} from "react";

/**
 * Wraps `useActionState` for forms that must KEEP the user's input when the
 * server action returns an error.
 *
 * Why: a `<form action={fn}>` makes React 19 reset every uncontrolled input
 * after the action settles, including when it returned `{ error }`. Submitting
 * through `onSubmit` instead bypasses that automatic reset. The action is
 * dispatched manually with a FormData snapshot taken at submit time.
 *
 * Usage:
 *   const [state, onSubmit, pending] = usePreservedFormAction(myAction, {});
 *   <form onSubmit={onSubmit}> ... <SubmitButton pending={pending} /> </form>
 */
export function usePreservedFormAction<State>(
  action: (prevState: Awaited<State>, formData: FormData) => State | Promise<State>,
  initialState: Awaited<State>,
) {
  const [state, dispatch, pending] = useActionState<State, FormData>(
    action,
    initialState,
  );

  const onSubmit = useCallback(
    (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      const formData = new FormData(event.currentTarget);
      // A native submit includes the clicked button's name/value. Re-add it here,
      // because the manual dispatch below would otherwise drop it (e.g. approve/reject).
      const submitter = (event.nativeEvent as SubmitEvent).submitter;
      if (submitter instanceof HTMLButtonElement || submitter instanceof HTMLInputElement) {
        if (submitter.name && !submitter.disabled) {
          formData.append(submitter.name, submitter.value);
        }
      }
      startTransition(() => {
        dispatch(formData);
      });
    },
    [dispatch],
  );

  return [state, onSubmit, pending] as const;
}
