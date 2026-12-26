# 11. Links between processes

## 11.1 Links

A **link** connects one process's **output port** to another process's **input port** (Section
2.4). It carries a value from one process to the other, just as a connection does inside a
process: on change, through the same queue, with no delay of its own.

A typical use is one process that measures or computes something many others need, such as the
outdoor temperature, an occupancy signal or the season, and several processes that use it. Each
process stays complete in itself, with ports that say what it needs and what it offers, and the
links say who feeds whom on this controller.

The rules are those of connections:

- **An input port has one source:**
  - a link;
  - or a binding to a sensor (Chapter 8);
  - or, through its block, a connection or a fixed value.

  A link onto an input that already has a source is refused with *Input already connected*.
- **An output port may feed any number of links**, and drive actuators at the same time.
- **A process may link to itself**, an output port to one of its own input ports.
- **Removing a link** returns the input to its resting value, at once.
- **A stopped process's outputs keep their last values**, and so do the links from it. When it
  starts again, it sends its values over its links.

**Links end by themselves** when what they name goes away:
- either process is deleted;
- either port is removed;
- either port is **renamed**: a link names its ports, and the renamed port is no longer the
  port the link was made with.

Renaming a process or a block keeps its links.

## 11.2 Linking from inside a process

Right-click a block's input or output, or a process port's marker, and choose *Link to
process…*. The dialog lists the other processes' ports that fit: outputs for an input, inputs for
an output. If no process port exposes the block port yet, the dialog makes one first, and asks its
name. An input that already has a source is shown but cannot be chosen.

The other process needs a port to link to. If it has none, open it first and expose one (Section
5.12).

The marker then shows the other end (`⇄ Outdoor.temperature`), in both processes. *Unlink from …*
in the same menus removes the link. Ctrl+Z undoes both.

## 11.3 The process map

*Map* above the process list shows every process, the links between them and the I/O they are
bound to, in the editor's place.

![The process map: sensors on the left, processes in the middle, actuators on the right](../images/screenshots/process-map.png)

- **Each process** is a box with its name, its running mark and a red tint while it is stopped.
  Its input ports are on the left and its output ports on the right. Point at it for its
  description.
- **Each channel in use** is a blue tag, as the process ports are inside a process: sensors on the
  far left, actuators on the far right, with the names you gave them (Chapter 8). Point at one for
  its I/O module.
- **Each binding** is a dashed line between a channel and a process port, with the channel's live value.
  *All channels*, in the map's corner, shows the free channels as well.
- **Each link** is a line from an output port to an input port. The value it carries is shown on
  it, live. A stopped process sends nothing, so its links keep their last value.

**The layout is automatic.** Among the processes, those that no other process feeds are in the first column,
and every other one stands right of the processes that feed it. The map arranges itself
again when a process, a port, a link or a binding comes or goes. You can drag a process aside to see
better, but the next change puts it back. The channels stay at the sides, level with their ports.
Move around as in the process editor (Section 5.1): drag with the right mouse button or use the
wheel, and Ctrl+wheel to zoom. Dragging the empty map with the left button works too.

**Making a link.** Drag from an output port's socket to an input port's socket. **Removing
one**: pull its end off the input port and drop it on the empty map, or right-click it and
choose *Delete link*. If you drop a line on an input that already has one, the new line takes its
place. Ctrl+Z and Ctrl+Shift+Z (or Ctrl+Y) undo and redo your own link changes,
while the map is shown. As in the editor, a change someone else has made since is not undone.

**Binding.** Turn on *All channels*, and drag from a sensor to an input port, or from an output port
to an actuator. Pull the line off, or right-click it and choose *Unbind*, to end the binding. A
sensor cannot be joined straight to an actuator: a process goes between them. A binding belongs to
its process, so save the process afterwards (Section 11.4).

**Opening a process.** Double-click it, or right-click it and choose *Open*. The browser's back
button returns to the map, whose address is `/?map`.

Programmers and admins make and remove links and bindings. Viewers and operators see the map but do not change
it.

## 11.4 Saving and moving links

**Links are saved at once.** A link is wiring between processes, not part of any one process,
so making or removing one marks no process unsaved. A process port made for it is part of
its process, though: save that process, or the link cannot be made again after a restart. The controller writes its links to its
storage straight away, and makes them again when it starts:
- after every process is loaded, and before any starts;
- so that each linked input sees its source's first value.

**In files** (Chapter 9):
- **A backup** holds every link, and restoring it makes them once the processes are there.
- **A single process's download** holds none, since a link reaches another process.
- **Uploading a process that replaces one on the controller** keeps that process's links. The
  upload makes them again after the new version, as long as the new version still has the ports
  they name.

The upload dialog says how many links it makes, and its report lists each.

::: tip Coming from IEC 61131-3
Links take the place of global variables shared between programs. They are explicit and
one-way, and each input has exactly one writer, so the map shows who feeds whom.
:::
