import { checkGuess } from '../../../../lib/gameMatch';
import { createServiceClient, checkListAccess } from '../../../../lib/gameAccess';

// Kollar en gissning helt server-side. Klienten skickar bara texten
// och vilka ranks den redan har rätt på - den FULLA listan med facit
// hämtas bara här, med service role-nyckeln, och skickas ALDRIG till
// webbläsaren i sin helhet. Enda som returneras är själva träffen
// (om det blev rätt) - resten av listan förblir okänd för klienten.
export async function POST(request) {
  try {
    const { listId, guess, guessedRanks } = await request.json();

    if (!listId || typeof guess !== 'string' || !guess.trim()) {
      return Response.json({ error: 'Ogiltig förfrågan.' }, { status: 400 });
    }

    const supabaseAdmin = createServiceClient();

    const access = await checkListAccess(request, supabaseAdmin, listId, 'guess_mode');
    if (!access.ok) {
      return Response.json({ error: access.error }, { status: access.status });
    }
    const listRow = access.listRow;

    const { data: items } = await supabaseAdmin
      .from('list_items')
      .select('rank, name, value, aliases')
      .eq('list_id', listId);

    const result = checkGuess(guess, items || [], Array.isArray(guessedRanks) ? guessedRanks : [], listRow.guess_mode || 'default');
    return Response.json(result);
  } catch (err) {
    return Response.json({ error: err.message }, { status: 500 });
  }
}
