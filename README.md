# Clause Cabinet

How do you know a computer chip works before anyone builds it? You try to break the design.

**[Four of these are broken](gumball/)** lets you have a go. There are five gumball machines, and each one runs on a real chip design. Drop in balls, turn the crank, and work out what's wrong with each machine. You can't see inside.

![Playing with a broken gumball machine and finding the fault](docs/images/gumball.webp)

Download [`gumball/index.html`](gumball/index.html) and open it. There's nothing to install.

The machines are a queue, a small part found in most chips. Two sides put things in, one side takes them out, and it holds four. The design is about 60 lines of SystemVerilog. It's turned into about 300 logic gates, and the page runs those gates and lights them up as you play.

**Try everything** does what a person can't. It puts the working chip in all 5,248 situations it can ever get into and tries every move in each one, 188,928 in all. It never breaks a rule. The broken ones are caught in one or two moves.

## Test it with real chip tools

There's also a workbench that runs the tools chip designers use: Icarus Verilog to simulate the design, and Yosys with the Yices solver to search for a mistake. When they find one, you can go through it tick by tick.

![A chip moving on too early, with the first broken rule marked](docs/images/workbench.jpg)

```sh
python scripts/bootstrap.py
python -m cabinet.server --port 8908 --workspace .runtime/demo
```

Then open <http://127.0.0.1:8908/>. You need Python 3.13 or newer on Windows or Linux. The first command downloads about 600 to 750 MB of tools into this folder and checks them.

To fill it with examples, run `python scripts/seed_demo.py` in a second terminal.

## How it's checked

- The working chip is tested with 2,048 random ticks in Icarus, searched 16 ticks deep with Yices, and tried in every situation on the page. All of them agree.
- All four broken versions are caught by all three.
- A separate Node script reads the raw recordings and works out what should have happened. It shares no code with the app.
- Another test kills the app in the middle of a run and checks that it never counts as a pass.

```sh
npm test
python -m unittest discover -s tests
```

<details>
<summary>Good to know</summary>

- It's a design only. Nobody has built the chip, and this doesn't check how fast it could run.
- Trying everything uses two kinds of ball from each side instead of 256. The chip never looks at what's on a ball.
- The faults were put in on purpose.
- The first version of this repo checked lists of yes or no rules for contradictions. It's still in `legacy/`.

</details>

More: [how it works](docs/ARCHITECTURE.md), [running it](docs/RUNBOOK.md), [what was tested](docs/VALIDATION.md), [sources and licences](docs/PROVENANCE.md).
