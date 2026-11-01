import { useEffect, useRef, useState } from 'react';
import {
  MAX_PROJECT_BYTES,
  PROJECT_EXTENSION,
  projectFromHash,
  projectFromJson,
  projectLink,
  projectToJson,
  type Project,
} from './project';

interface Props {
  /** The project as it is now, for Save and Share. */
  project: () => Project;
  /** What the project is called, for the file name Save suggests. */
  name: string;
  /** Starts a new, empty project. */
  onNew: () => void;
  /** Replaces the project with one from a file or a shared link; false if the user kept theirs instead. */
  onOpen: (project: Project, name: string, shared?: boolean) => boolean;
}

// Some apps cut links longer than this when they're sent.
const LONG_LINK = 8000;

/** The browser's save dialog (Chrome and Edge); other browsers download the file instead. */
type SaveDialog = (options: {
  suggestedName: string;
  types: { description: string; accept: Record<string, string[]> }[];
}) => Promise<FileSystemFileHandle>;

/**
 * New starts an empty project. Save writes the project to a file and Open reads one back; Share makes a link that opens
 * a copy of it. A link opened in this page (on load, or pasted into the address bar) replaces the project.
 */
export function ProjectMenu({ project, name, onNew, onOpen }: Props) {
  const [message, setMessage] = useState<{ error: boolean; text: string; link?: string } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const latestOpen = useRef(onOpen);
  useEffect(() => {
    latestOpen.current = onOpen;
  });

  useEffect(() => {
    let cancelled = false;
    const openLink = async () => {
      try {
        const shared = await projectFromHash(window.location.hash);
        if (!shared || cancelled) return;
        if (latestOpen.current(shared, 'shared project', true)) {
          setMessage({ error: false, text: 'This is your own copy of a shared project. Save it to keep a file of it.' });
        }
      } catch (error) {
        if (!cancelled) setMessage({ error: true, text: (error as Error).message });
      }
      // The project is open now; keeping the link in the address bar would reopen it, edits lost, on reload.
      if (!cancelled) history.replaceState(null, '', window.location.pathname + window.location.search);
    };
    void openLink();
    window.addEventListener('hashchange', openLink);
    return () => {
      cancelled = true;
      window.removeEventListener('hashchange', openLink);
    };
  }, []);

  async function save() {
    const fileName = `${name.replace(/[\\/:*?"<>|]+/g, '').trim() || 'project'}${PROJECT_EXTENSION}`;
    const blob = new Blob([projectToJson(project())], { type: 'application/json' });
    const showSaveFilePicker = (window as { showSaveFilePicker?: SaveDialog }).showSaveFilePicker;
    setMessage(null);
    if (showSaveFilePicker) {
      try {
        const handle = await showSaveFilePicker({
          suggestedName: fileName,
          types: [{ description: 'Enki project', accept: { 'application/json': [PROJECT_EXTENSION] } }],
        });
        const writable = await handle.createWritable();
        await writable.write(blob);
        await writable.close();
      } catch (error) {
        // Closing the dialog isn't an error.
        if ((error as Error).name !== 'AbortError') setMessage({ error: true, text: `Couldn’t save: ${(error as Error).message}` });
      }
      return;
    }
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = fileName;
    link.click();
    // Firefox can lose the download if its address goes before the click is handled.
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }

  async function open(file: File) {
    try {
      if (file.size > MAX_PROJECT_BYTES) throw new Error('This file is too big to be an Enki project.');
      onOpen(projectFromJson(await file.text()), file.name.replace(/\.[^.]*$/, ''));
      setMessage(null);
    } catch (error) {
      setMessage({ error: true, text: `Couldn’t open ${file.name}. ${(error as Error).message}` });
    }
  }

  async function share() {
    const link = await projectLink(project(), window.location.origin + window.location.pathname);
    const copied = await navigator.clipboard.writeText(link).then(
      () => true,
      () => false,
    );
    const long = link.length > LONG_LINK ? ' It’s long, so some apps may cut it short; Save makes a file instead.' : '';
    setMessage({
      error: false,
      text: `${copied ? 'Link copied.' : 'Copy this link.'} Anyone who opens it gets their own copy of this project.${long}`,
      link,
    });
  }

  return (
    <>
      <span className="project-buttons">
        <button
          onClick={() => {
            setMessage(null);
            onNew();
          }}
          title="Start an empty project on this board"
        >
          New
        </button>
        <button onClick={save} title={`Save the project as a ${PROJECT_EXTENSION} file`}>
          Save
        </button>
        <button onClick={() => fileInput.current?.click()} title="Open a project you saved">
          Open…
        </button>
        <button onClick={share} title="Make a link that opens this project">
          Share
        </button>
        <input
          ref={fileInput}
          type="file"
          accept={`${PROJECT_EXTENSION},application/json`}
          hidden
          onChange={(event) => {
            const file = event.target.files?.[0];
            // Clearing it lets the same file be opened again.
            event.target.value = '';
            if (file) void open(file);
          }}
        />
      </span>
      {message && (
        <div className={message.error ? 'project-message error' : 'project-message'} role={message.error ? 'alert' : 'status'}>
          <p>{message.text}</p>
          {message.link && (
            <input aria-label="Link to this project" readOnly value={message.link} onFocus={(event) => event.target.select()} />
          )}
          <button aria-label="Close" onClick={() => setMessage(null)}>
            ×
          </button>
        </div>
      )}
    </>
  );
}
