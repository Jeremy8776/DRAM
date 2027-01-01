/**
 * Lets the user talk over a spoken reply: decides whether words from the microphone are theirs or DRAM's own voice.
 *
 * The system takes most of DRAM's voice out of the microphone. What is left of it is known by its words: they are the
 * ones that DRAM says at that moment. Loudness alone cannot tell, because it depends on the speakers and the room.
 *
 * Invariants: DRAM never answers itself; once a sentence is known to be the user's, it stays theirs to its end.
 */
const segmenter = new Intl.Segmenter(undefined, { granularity: 'word' });
const wordsOf = (text: string) => [...segmenter.segment(text.toLowerCase())].filter(({ isWordLike }) => isWordLike).map(({ segment }) => segment);

/** So many words in a row from the reply are an echo. Fewer can be the start of the user's own sentence. */
const SURELY_ECHO = 4;
/** One new word in a quick guess can be a noise. A finished sentence may be one word, such as "stop". */
const SURELY_USER = 2;

/** How many of the words are not in what DRAM said, and whether they are enough to be somebody else's. */
function compare(text: string, said: string) {
    const own = new Set(wordsOf(said));
    const words = wordsOf(text);
    const fresh = words.filter((word) => !own.has(word)).length;
    // An echo is sometimes misheard, so one wrong word in a few does not make it the user's.
    return { count: words.length, fresh, isUsers: fresh > 0 && fresh * 2 >= words.length };
}

export class TalkOver {
    private isUsers = false;

    /** `cutReply` stops the voice and the rest of the reply that it reads. */
    constructor(private cutReply: () => void) { }

    /** A guess at a sentence that goes on. `said` is what DRAM said meanwhile, or empty. */
    draft(text: string, said: string): 'user' | 'unsure' | 'echo' {
        if (!said || this.isUsers) return 'user';
        const { count, fresh, isUsers } = compare(text, said);
        if (!isUsers) return count >= SURELY_ECHO ? 'echo' : 'unsure';
        if (fresh < SURELY_USER) return 'unsure';
        this.isUsers = true;
        this.cutReply();
        return 'user';
    }

    /** Whether a finished sentence is the user's. `asked` is true when they pressed send for it. */
    finished(text: string, said: string, asked: boolean): boolean {
        const isUsers = Boolean(text) && (!said || asked || this.isUsers || compare(text, said).isUsers);
        this.forget();
        if (isUsers) this.cutReply();
        return isUsers;
    }

    /** The sentence is gone. */
    forget() {
        this.isUsers = false;
    }
}
