package app.marmaladeplayer.mobile;

public final class PrelaunchInterlockTest {
    private static void require(boolean value) { if (!value) throw new AssertionError(); }
    public static void main(String[] ignored) {
        PrelaunchInterlock gate = new PrelaunchInterlock();
        long staged = gate.reserveStaging(false);
        long launcher = gate.beginEntry(100);
        require(launcher >= 0 && gate.reserveStaging(false) == -1);
        require(!gate.markSubmitted(staged, 1, 101, false));
        require(gate.adoptEntry(launcher) && !gate.adoptEntry(launcher));
        require(gate.reserveStaging(false) == -1);
        gate.detachPlayer();
        require(!gate.markSubmitted(staged, 1, 101, false)); // ABA
        long cancelled = gate.beginEntry(102);
        gate.cancelEntry(cancelled);
        require(!gate.adoptEntry(cancelled));
        require(gate.reserveStaging(true) < 0); // Floating PiP, room or async work
        long valid = gate.reserveStaging(false);
        require(gate.markSubmitted(valid, 101, 200, false));
        require(gate.beginEntry(201) < 0 && gate.mayEnter(201) == PrelaunchInterlock.Entry.WAIT);
        require(gate.mayEnter(30_199) == PrelaunchInterlock.Entry.WAIT);
        require(gate.mayEnter(30_200) == PrelaunchInterlock.Entry.RECONCILE);
        require(gate.beginEntry(30_201) < 0 && gate.reserveStaging(false) < 0);
        require(!gate.consumeResult(101, PrelaunchInterlock.SessionResult.LIVE));
        require(!gate.consumeResult(101, PrelaunchInterlock.SessionResult.UNKNOWN));
        require(!gate.consumeResult(100, PrelaunchInterlock.SessionResult.MISSING_OR_FINISHED));
        require(gate.consumeResult(101, PrelaunchInterlock.SessionResult.MISSING_OR_FINISHED));
        require(gate.beginEntry(31_000) > 0);
        PrelaunchInterlock rebooted = new PrelaunchInterlock();
        rebooted.recoverSubmitted(101, 50_000);
        require(rebooted.mayEnter(100) == PrelaunchInterlock.Entry.RECONCILE);
        require(!rebooted.consumeResult(102, PrelaunchInterlock.SessionResult.MISSING_OR_FINISHED));
        require(rebooted.consumeResult(101, PrelaunchInterlock.SessionResult.MISSING_OR_FINISHED));

        require("ABCD2345".equals(PrelaunchInterlock.roomCode("marmaladeplayer://join/abcd2345")));
        require("ABCD2345JKLM".equals(PrelaunchInterlock.roomCode("https://marmaladeum.com/?room=ABCD2345JKLM")));
        require("ABCD2345".equals(PrelaunchInterlock.roomCode("https://marcusdhaynes.github.io/MarmaladePlayer/?room=ABCD2345")));
        for (String reject : new String[] {"https://marmaladeum.com.evil.invalid/?room=ABCD2345",
                "https://marmaladeum.com@evil.invalid/?room=ABCD2345", "https://marmaladeum.com:8000/?room=ABCD2345",
                "https://marmaladeum.com/?room=ABCD2345&room=XXXX2345", "https://marmaladeum.com/?room=ABCD2345#hack",
                "https://marmaladeum.com/?room=ABCD2345&session=secret", "https://marmaladeum.com/oauth?room=ABCD2345",
                "marmaladeplayer://join/ABCD2345?room=ABCD2345", "marmaladeplayer://join/%2FABCD2345",
                "file:///MarmaladePlayer/?room=ABCD2345", "http://marmaladeum.com/?room=ABCD2345",
                "intent://join/ABCD2345#Intent;scheme=marmaladeplayer;end"}) {
            require(PrelaunchInterlock.roomCode(reject) == null);
        }
        System.out.println("PASS: prelaunch contention/recovery and protected room link admission.");
    }
}
