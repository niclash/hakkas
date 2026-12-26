# 10. Users, roles and sessions

Everyone who uses a controller logs in as a user, and every user has a role. The role decides what
the editor offers and what the controller accepts. An administrator manages the users in the
editor (10.3). The first one is made on the controller itself (Section 16.3).

## 10.1 Roles

| Role | May |
|---|---|
| **viewer** | see every process, its values, the I/O and the device window; select and copy blocks; download processes and make backups |
| **operator** | everything a viewer may, and start and stop processes |
| **programmer** | everything an operator may, and change processes; create, rename, save, delete and upload them; bind to the I/O; create composite types and upload type files |
| **admin** | everything a programmer may, and add, change and remove users |

The permissions one by one:

| Permission | viewer | operator | programmer | admin |
|---|:-:|:-:|:-:|:-:|
| See processes, their blocks, connections and fixed values | ✓ | ✓ | ✓ | ✓ |
| See the process map, the links and the bindings | ✓ | ✓ | ✓ | ✓ |
| See the block types and the composite types' contents | ✓ | ✓ | ✓ | ✓ |
| See the environment and the device window | ✓ | ✓ | ✓ | ✓ |
| Watch live values | ✓ | ✓ | ✓ | ✓ |
| See the controller's messages | ✓ | ✓ | ✓ | ✓ |
| Copy blocks to the clipboard | ✓ | ✓ | ✓ | ✓ |
| Download processes, bindings and the environment | ✓ | ✓ | ✓ | ✓ |
| Start and stop processes |  | ✓ | ✓ | ✓ |
| Add, move, rename and delete blocks |  |  | ✓ | ✓ |
| Make and remove connections, and change fixed values |  |  | ✓ | ✓ |
| Add, rename and remove process ports |  |  | ✓ | ✓ |
| Bind to the I/O, and link processes |  |  | ✓ | ✓ |
| Name the I/O channels |  |  | ✓ | ✓ |
| Create, rename and delete processes |  |  | ✓ | ✓ |
| Save processes |  |  | ✓ | ✓ |
| Create, change and delete composite types |  |  | ✓ | ✓ |
| Upload processes, backups and type files |  |  | ✓ | ✓ |
| Change their own password | ✓ | ✓ | ✓ | ✓ |
| Add and remove users, change roles and passwords |  |  |  | ✓ |

An operator starts and stops, but does not save. Whether a process starts after a power cut is
part of what is saved (Section 6.4), so an operator's start or stop lasts until the controller
restarts, unless a programmer saves the process.

**The editor offers only what your role allows.** A viewer sees no *New…*, no block types and no
editing items in the menus. The inspector is read-only, and dragging a block or a line does
nothing. The top bar says what that means: *Viewer — read only*, or *Operator — starts and stops,
no editing*.

![A viewer's screen](../images/screenshots/viewer.png)

**The controller checks too.** Every command is checked against the role by the controller
itself, so a browser that offered more could still do no more. A refused command shows the
controller's message, such as *Not permitted: graph:addnode*.

*About* in the top bar shows the controller you are connected to (its name, version and id) and
your user, role and permissions in the controller's own terms.

![About](../images/screenshots/about.png)

**Choosing roles.** Give each person the least role that lets them do their job:
- a viewer for those who follow the plant;
- an operator for those who run it;
- a programmer for those who change its programs;
- an admin for those who decide who may do what.

An operator's stop is a powerful action (Section 6.3).

## 10.2 Sessions

**Logging in.** Your password never travels over the network: the browser proves to the
controller that it knows it, and the controller proves to the browser that it knows you. A
controller that cannot prove it is refused, with *The server could not prove its identity*.

**Staying logged in.** A session survives a reload of the page, and closing and opening it again:
hakkas keeps a one-time key for it in the browser, never the password. It ends:

- **after 30 minutes without activity**;
- **after 12 hours in all**;
- **when you choose *Logout***;
- **when the controller restarts**: it forgets its sessions, so everyone logs in again.

An administrator can change both times (Section 16.2). When a session ends, the editor returns to
the login screen. A session that ended normally asks for the password without an error.

**A lost connection** is not the end of a session. The editor stays as it was but read-only, its
live values struck through, and a banner says that it is reconnecting:
- It tries again after 1, 2, 4, 8 and 16 seconds, then every 30 seconds; *Retry now* tries at once.
- Once back, it reopens the process you had open and watches what you watched.
- If the session ended meanwhile, it asks you to log in again.

**Failed logins.** After three failed logins the connection is closed. Repeated failures from one
address are slowed down, by up to a minute per attempt, so that passwords cannot be guessed
quickly. A person who mistyped waits at most a moment.

**Several tabs and people.** Each browser tab has its connection, its undo history and its
watches. Tabs of one browser share the login. Any number of users can be logged in at once (an
administrator can limit the number of connections), and each sees the others' edits as they
happen (Section 6.5).

## 10.3 Managing users

**Users…** in the top bar, which only an admin sees, lists the users and their roles.

![The Users dialog](../images/screenshots/users.png)

- **Add a user…** asks for a name, a role and a password, twice. The user can log in at once.
- **A role** is changed in the list.
- **New password…** is for a user who has forgotten theirs. Nobody can look up the old one.
- **Remove…** asks first, then removes the user.

A user whose role or password changes, or who is removed, is logged out at once, everywhere. There
must always be an admin: the last one can be neither removed nor given another role.

**Your own password**: click your name in the top bar. You give the old password and the new one
twice, are logged out everywhere, and log in with the new one. Every role may do this.

A password has at least 8 characters. It never travels over the network, neither here nor when
you log in.
