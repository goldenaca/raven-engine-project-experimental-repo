import { supabase } from '../src/db/client';

(async () => {
  const { data } = await supabase.from('event_log').select('*').limit(1);
  if (data && data[0]) {
    console.log('\nevent_log columns:', Object.keys(data[0]));
    console.log('\nFull row:');
    console.log(JSON.stringify(data[0], null, 2));
  } else {
    console.log('no data');
  }
  process.exit(0);
})();
