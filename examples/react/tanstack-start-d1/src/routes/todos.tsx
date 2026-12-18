import {
  ExclamationCircleIcon,
  PlusIcon,
  TrashIcon
} from "@heroicons/react/24/outline"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { createFileRoute } from "@tanstack/react-router"
import { useState } from "react"

import type { Notice } from "../components/notice"
import { NoticeAlert } from "../components/notice"
import { PendingSpinner } from "../components/pending-spinner"
import { SignedOutCard } from "../components/signed-out-card"
import { UNEXPECTED } from "../hooks/use-report-error"
import { useUser } from "../hooks/use-user"
import { addTodo, deleteTodo, listTodos, setTodoCompleted } from "../lib/data"

export const Route = createFileRoute("/todos")({
  head: () => ({
    meta: [
      { title: "Your todos · auth.ts Demo" },
      {
        name: "description",
        content: "A todo list scoped to you by the server."
      }
    ]
  }),
  component: TodosPage
})

function TodosPage() {
  const { data: user, isPending } = useUser()
  const queryClient = useQueryClient()
  const todos = useQuery({ queryKey: ["todos"], queryFn: () => listTodos() })
  const [title, setTitle] = useState("")
  const [notice, setNotice] = useState<Notice | null>(null)
  const callbacks = {
    onMutate: () => setNotice(null),
    onError: () => setNotice({ text: UNEXPECTED, tone: "error" }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["todos"] })
  }
  const add = useMutation({ mutationFn: addTodo, ...callbacks })
  const toggle = useMutation({ mutationFn: setTodoCompleted, ...callbacks })
  const remove = useMutation({ mutationFn: deleteTodo, ...callbacks })

  if (isPending) return <PendingSpinner />

  if (!user) {
    return (
      <SignedOutCard title="Your todos">
        Sign in to see them. Rows are scoped by the server, not by this page.
      </SignedOutCard>
    )
  }

  const remaining = (todos.data ?? []).filter((todo) => !todo.completed).length

  return (
    <section className="flex flex-col gap-6">
      <div className="flex items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Your todos</h1>
          <p className="text-sm text-base-content/60">
            Signed in as{" "}
            {user.emailAddress ??
              user.phoneNumber ??
              `guest ${user.id.slice(0, 8)}`}
          </p>
        </div>
        {todos.data ? (
          <div className="badge badge-soft badge-primary">{remaining} left</div>
        ) : null}
      </div>

      <form
        className="join w-full"
        onSubmit={(event) => {
          event.preventDefault()
          const submitted = title.trim()
          if (!submitted) return
          add.mutate(
            { data: submitted },
            {
              onSuccess: () =>
                setTitle((draft) => (draft.trim() === submitted ? "" : draft))
            }
          )
        }}
      >
        <input
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          placeholder="Something to do"
          className="input join-item flex-1"
        />
        <button
          type="submit"
          disabled={add.isPending}
          className="btn btn-primary join-item"
        >
          <PlusIcon className="size-4" />
          Add
        </button>
      </form>

      {notice ? <NoticeAlert notice={notice} /> : null}

      {todos.isError ? (
        <div role="alert" className="alert alert-error alert-soft text-sm">
          <ExclamationCircleIcon className="size-4 shrink-0" />
          <span>Could not load todos: {String(todos.error)}</span>
        </div>
      ) : null}

      <ul className="list rounded-box bg-base-100 shadow-sm">
        {todos.isPending ? (
          <li className="p-4 text-center">
            <span className="loading loading-dots" />
          </li>
        ) : null}
        {(todos.data ?? []).map((todo) => (
          <li key={todo.id} className="list-row items-center">
            <input
              type="checkbox"
              className="checkbox checkbox-primary"
              checked={todo.completed}
              onChange={() =>
                toggle.mutate({
                  data: { id: todo.id, completed: !todo.completed }
                })
              }
            />
            <span
              className={
                todo.completed
                  ? "list-col-grow text-base-content/40 line-through"
                  : "list-col-grow"
              }
            >
              {todo.title}
            </span>
            <button
              type="button"
              onClick={() => remove.mutate({ data: todo.id })}
              disabled={remove.isPending}
              aria-label={`Delete ${todo.title}`}
              className="btn btn-ghost btn-square btn-sm text-base-content/60"
            >
              <TrashIcon className="size-4" />
            </button>
          </li>
        ))}
        {todos.data?.length === 0 ? (
          <li className="p-4 text-center text-sm text-base-content/60">
            Nothing yet — add one above.
          </li>
        ) : null}
      </ul>
    </section>
  )
}
