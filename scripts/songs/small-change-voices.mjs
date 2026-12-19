// Each part contains the per-note instrument and its shared effects.
const hp = {mode:'highpass'}, bp = {mode:'bandpass'};
const frame = (...partials) => Array.from({length:32}, (_,i) => Math.round((partials[i] || 0) * 31500));
const bars = points => points.map(([t,v]) => [t/4,v]);

const light = [
  [64,630],[80,920],[92,2900],[96,660],[110,1380],[121,590],[127,2350],
  [132,540],[144,2020],[151,770],[160,395],[165,580],[170,1730],[176,570],
  [183,2500],[192,430],[197,1380],[202,2700],[206,670],[212,1870],[221,3210],
  [224,570],[236,1310],[248,3520],[256,750],[268,1090],[276,2340],[283,810],
  [294,1600],[308,760],[316,2800],[320,410],[325,1930],[334,860],[347,3260],
  [352,920],[362,1680],[375,1050],[382,3290],[394,980],[403,3530],[413,430],
];
const sweep = direction => Array.from({length:88}, (_,i) => [
  64 + i*4, direction * [0,.5,-.35,.61,-.58,.27,-.63,.32][i%8],
]);

export function instruments(part, moves) {
  // A tap excites a disc with stretched partials and a much shorter wooden sound.
  // The second read head slows almost to a stop as the coin spins up.
  part('coin','Spinning coin',5,.505,
    [[0,.03],[.44,-.38],[.88,.5],[1.3,-.48],[1.7,.45],[2.1,-.38],[2.5,.28],[2.85,-.16],[3.3,0],
     [5,.19],[7,.44],[9,-.49],[12,.12],[15,-.5],[18,.43],[20,-.26],[24,.49],[28,-.45],[32,.04],
     [34,-.6],[37,.55],[40,-.55],[44,.53],[46,.05],[48,0],[51,.4],[54,-.54],[57,.32],[61,0],[62.4,.32],[63.2,-.12],[63.6,0], ...sweep(1)],
    {table:.32,vault:.44},({add,post,gate,pitch,finish,hit,times,motion})=>{
      const tap=add('rim','exciter.burst',{gate,duration:.0013,brightness:.9,amplitude:.66});
      const disc=add('silver','resonator.modal',{excitation:tap,frequency:pitch,decay:.64,structure:.1925,
        damping:.135,brightness:.85},{modes:5});
      const edge=add('bevel','oscillator',{frequency:times('edge-frequency',pitch,2.634),amplitude:.165});
      const wood=add('wood','oscillator.phase',{frequency:times('board-frequency',pitch,.304),amplitude:.36,feedback:.134});
      const body=times('contact',[wood,tap],hit('knock',.065,-.62,.0001));
      const dry=finish([disc,body,times('tinkle',edge,hit('ring',.19,-.46))],hit('settle',.43,-.04,.0001));
      const speed=motion('size','Coin · stretch',bars([
        [0,.013],[1.46,.013],[2,.104],[2.65,.282],[3.98,.792],[5,.834],[6,.01],
        [14,.01],[15.84,.546],[16.65,.61],[17.7,.01],[28.5,.01],[30,.405],[31.8,.82],[33,.015],
        [35,.015],[36,.2],[39,.97],[40,.013],[43,.013],[44,.19],[46, .913],[47.6,.01],
        [55,.01],[55.99,.366],[57,.01],[60,.01],[61.75,.65],[62.45,.01], ...moves.stretch]),.013);
      const head=post('fall','delay',{in:dry,seconds:speed,feedback:.16});
      const cut=post('rumble','filter.svf',{in:head,cutoff:86},hp);
      const wet=motion('depth','Coin · distance',bars([
        [0,0],[1.37,0],[2.3,.68],[3.56,1],[3.71,0],[14,0],[14.5,.84],[16,.86],[16.45,0],
        [28.5,0],[29,.6],[31.6,1],[31.96,0],[35,0],[35.8,1],[39,1],[39.5,0],
        [43,0],[43.5,.8],[46,.98],[46.3,0],[55,0],[55.52,.88],[56,.65],[56.4,0],[60,0],[60.4,.92],[61.75,.98],[61.9,0], ...moves.distance]),0);
      const dub=post('deep','saturator',{in:cut,drive:8,trim:-2,mix:.92});
      const echoes=post('widen','delay',{in:dub,seconds:[.021,.067],feedback:.32});
      const spill=post('echo-level','gain',{in:echoes,gain:.48});
      const near=post('perspective','add',{a:1,b:post('retreat','gain',{in:wet,gain:-.63})});
      const detail=post('here','gain',{in:dry,gain:near});
      const falling=post('throw','gain',{in:[dub,spill],gain:wet});
      return post('sheen','filter.svf',{in:[detail,falling],cutoff:11400,q:.72});
    });

  part('kick','Dead weight',2,.82,0,{table:.055},({add,gate,hit,plus,times,finish,post})=>{
    const frequency=plus('root',[times('edge',hit('tick',.023,-.81,0),525),times('throw',hit('bend',.156,-.79,0),108)],46.25);
    const skin=add('leather','oscillator.phase',{frequency,feedback:.041,amplitude:1});
    const tip=add('tip','exciter.burst',{gate,duration:.012,brightness:.38,amplitude:.68});
    const dry=finish([skin,tip],hit('length',.365,-.46,.00038));
    return post('weight','saturator',{in:dry,drive:5.2,trim:-1.55,mix:.84});
  });
  part('snare','Latch',3,.63,0,{vault:.25,table:.54},({add,hit,gate,plus,times,finish,post})=>{
    const skin=add('wood','oscillator.phase',{frequency:plus('shell',times('tight',hit('slope',.086,-.72,0),138),182),feedback:.085,amplitude:.73});
    const wire=add('spring','oscillator',{frequency:342,amplitude:.26});
    const knock=times('knock',[skin,wire],hit('body',.217,-.6));
    const noise=add('splash','noise',{amplitude:1.04});
    const sand=add('sand','filter.svf',{in:noise,cutoff:2440,q:.79},bp);
    const spit=add('spit','filter.svf',{in:noise,cutoff:6600},hp);
    const crack=times('crack',[sand,times('sparkle',spit,.37)],hit('tail',.304,-.67,.003));
    const dry=finish([knock,crack],hit('close',.46,.52));
    const snap=post('density','saturator',{in:dry,drive:6.4,trim:-2.3,mix:.85});
    const flame=post('clap','delay',{in:snap,seconds:[.011,.023],feedback:.16});
    return [snap,post('flam','gain',{in:flame,gain:.32})];
  });
  part('sand','Fine grit',3,1.08,-.23,{table:.24,orbit:.115},({add,env,pitch,times,finish})=>{
    const foil=add('foil','noise',{amplitude:.34});
    const mod=add('bend','oscillator',{frequency:times('spacing',pitch,2.72),amplitude:.51});
    const steel=add('shimmer','oscillator.phase',{frequency:times('high',pitch,5.51),phase:mod,amplitude:.073});
    const air=add('air','filter.svf',{in:[foil,steel],cutoff:6880,q:.86},hp);
    return finish(add('top','filter.svf',{in:air,cutoff:14200}),env('choke',.0006,.29,.135,.034,-.79));
  });

  // Mono pressure below the moving midrange. Both listen to the kick.
  part('sub','Gravity',2,.76,0,{},({add,pitch,plus,times,env,finish,post})=>{
    const fall=env('scoop',.001,.118,0,.04,-.73);
    const f=times('tune',pitch,plus('bend',times('depth',fall,.137),1));
    const body=add('body','oscillator.wavetable',{frequency:f,amplitude:.96,position:fall},
      {frames:[frame(1,.24,.14,-.045,.029),frame(1,.4,.27,0,.09)]});
    const dry=finish(body,env('sustain',.01,.36,.83,.046));
    return post('harmonics','saturator',{in:dry,drive:5,trim:-2.8,mix:.79});
  },'bass-strip');
  part('jaw','Talking steel',2,.48,0,{vault:.13,table:.18},({add,pitch,plus,times,env,velocity,finish,post,motion})=>{
    const vowel=env('jaw',.022,.48,.12,.064,-.6);
    const accent=times('bite',velocity,vowel);
    const pulse=add('vibrato','lfo',{frequency:[2.38,2.44],depth:.145,offset:.226});
    const ratio=plus('gear',times('shift',accent,1.98),3.01);
    const pm=add('modulator','oscillator.phase',{frequency:times('spacing',pitch,ratio),feedback:.089,amplitude:[pulse,times('pressure',accent,.65)]});
    const throat=add('growl','oscillator.phase',{frequency:times('spread',pitch,[1.991,2.009]),phase:pm,feedback:.114,amplitude:.7});
    const reed=add('reed','oscillator.morph',{frequency:times('third',pitch,[3.003,2.997]),shape:.68,width:.29,amplitude:.38});
    const grit=finish([throat,reed],env('breath',.008,.36,.69,.059,-.39));
    const buzz=post('crease','wavefolder',{in:grit,drive:9,trim:-3,mix:.47});
    const mouth=motion('vowel','Steel · vowel',bars([
      [0,320],[4,270],[4.32,1380],[4.78,414],[5.41,242],[5.68,995],[6,410],[7.24,905],[7.53,246],[8,220],
      [8.44,369],[9,1160],[9.69,230],[10,540],[11,1280],[11.68,220],[12,257],[12.35,1430],[13,414],[13.74,237],
      [15,822],[16,190],[16.29,570],[16.94,1220],[17.31,352],[18,247],[19.9,590],[20.56,1440],[21.5,340],
      [22,240],[23.36,990],[24,190],[24.76,1750],[25.51,204],[26.7,310],[27,1480],[27.73,267],
      [28,380],[28.57,920],[29.68,260],[30.5,760],[31.68,215],[40,194],[46,1890],[48,1400],[48.28,248],
      [48.82,1090],[49.34,215],[50.5,296],[51.12,1470],[51.78,230],[52,353],[52.68,1950],[53.6,210],
      [54,490],[55,1290],[55.49,360],[56,230],[56.42,1360],[57,250],[57.38,860],[58,235],[59,350],[59.49,1120],
      [60,220],[60.43,1260],[61.66,160], ...moves.mouth]),550);
    const rasp=post('rasp','filter.svf',{in:buzz,cutoff:mouth,q:1.88},bp);
    const blend=post('colour','crossfade',{a:buzz,b:rasp,mix:.58});
    const tame=post('tube','saturator',{in:blend,drive:6,mix:.8,trim:-3});
    return post('split','filter.svf',{in:tame,cutoff:141},hp);
  },'bass-strip');

  part('pip','Liquid beads',5,.63,
    [[0,.26],[6,.26],[8,-.4],[10,.49],[12,-.38],[16,.12],[20,.67],[22,-.5],[24,-.35],[26,.39],[28,-.38],
     [32,.21],[36,-.65],[39,.62],[41,-.49],[45,.65],[50,.26],[52,-.47],[56,.62],[60,-.18], ...sweep(-1)],
    {orbit:.64,vault:.49,table:.27},({add,pitch,times,plus,env,finish})=>{
      const tick=env('plink',.0007,.091,.005,.033,-.68);
      const bend=plus('slope',times('scoop',tick,-.48),1);
      const frequency=times('tune',pitch,bend);
      const bubbles=add('rim','oscillator',{frequency:times('mode',pitch,3.012),amplitude:times('depth',tick,.42)});
      const glass=add('bubble','oscillator.phase',{frequency,phase:bubbles,amplitude:.61,feedback:.055});
      return finish(glass,env('surface',.002,.36,.03,.146,-.68));
    });

  part('cloud','Singing metal',9,.76,0,{vault:.85,orbit:.14},
    ({add,pitch,times,plus,env,finish,post,motion})=>{
      const drift=add('drift','lfo',{frequency:[.216,.304],depth:.0017,offset:[.997,1.003]});
      const f=times('spread',pitch,drift);
      const shimmer=add('breath','lfo',{frequency:[.57,.428],depth:.205,offset:.287});
      const swell=env('bloom',.46,.63,.1,.51,-.14,.28);
      const position=plus('light',shimmer,times('shine',swell,.51));
      const choir=add('vowel','oscillator.wavetable',{frequency:f,amplitude:.39,position},{frames:[
        frame(1,.11,.075,0,-.026),frame(.6,.11,-.34,.26,.1,0,.06,.02,-.01),
        frame(.36,.03,.075,-.07,.23,.27,.12,0,-.055,0,.03,.05)]});
      const ring=add('bowl','oscillator.phase',{frequency:times('octave',pitch,[2.005,1.995]),feedback:.032,amplitude:.042});
      const tone=finish([choir,ring],env('bow',.36,1.43,.68,1.67,-.29,.21));
      const cutoff=motion('air','Choir · light',bars([[0,410],[4,810],[8,530],[14,2200],[16,790],[21,490],[26,1400],
        [31,480],[32,910],[35,3100],[39.8,830],[44,3950],[47,1400],[48,830],[54,1100],[59.5,2930],[62,570], ...light]),1160);
      const source=post('window','filter.svf',{in:tone,cutoff,q:.81});
      return post('floor','filter.svf',{in:source,cutoff:195},hp);
    },'air-strip');

  // A cloud of irregular sparks, moving in stereo independently of the beat.
  part('dust','Shavings',2,.56,.05,{vault:.65,orbit:.47},
    ({add,pitch,times,plus,env,finish,post})=>{
      const density=add('drift','random.smooth',{frequency:[3.74,4.1],depth:211,offset:227});
      const sand=add('dust','noise.dust',{density,amplitude:.61});
      const edge=add('grain','resonator.modal',{excitation:sand,frequency:pitch,decay:.102,structure:.071,damping:.38,brightness:.84},{modes:5});
      const sound=finish([edge,times('lint',sand,.36)],env('rise',.18,.85,.39,.39,-.16));
      const fine=post('paper','filter.svf',{in:sound,cutoff:493},hp);
      return post('soften','filter.svf',{in:fine,cutoff:8100});
    });
  part('wind','Inhale',2,.64,0,{vault:.49,table:.24},
    ({add,pitch,times,plus,env,finish,post})=>{
      const rising=env('suction',.765,.19,.04,.025,-.32,.66);
      const f=plus('range',times('throat',pitch,[1,1.12]),times('height',rising,4150));
      const air=add('air','noise',{amplitude:[.67,.66]});
      const edge=add('scrape','filter.svf',{in:air,cutoff:f,q:1.35},bp);
      return finish(edge,rising);
    });


  // A low clay drum. The membrane and the rattle die at different rates.
  part('pot','Hollow steps',4,.64,.17,{table:.72,orbit:.17,vault:.14},
    ({add,hit,gate,times,plus,pitch,finish,post})=>{
      const skin=times('skin',pitch,plus('tension',times('drop',hit('flex',.15,-.74,0),.57),1));
      const rim=add('rim','oscillator',{frequency:times('ratio',skin,1.56),amplitude:.23});
      const drum=add('clay','oscillator.phase',{frequency:skin,phase:times('contact',rim,hit('hand',.137,-.61)),
        amplitude:.82,feedback:.064});
      const slap=add('slap','exciter.burst',{gate,duration:.029,amplitude:.73,brightness:.37});
      const edge=add('wood','oscillator',{frequency:times('wood-mode',pitch,4.27),amplitude:.23});
      const body=finish([drum,slap,times('stick',edge,hit('knock',.062,-.49))],hit('decay',.372,-.61));
      return post('weight','saturator',{in:body,drive:5.2,mix:.79,trim:-2.2});
    });

  // Dispersion brightens the pluck. A quiet pitched body carries it through the long echoes.
  part('wire','Tension wire',6,1.04,-.16,{vault:.71,orbit:.55,table:.29},
    ({add,gate,pitch,velocity,env,times,plus,finish,post})=>{
      const brightness=plus('light',times('accent',velocity,.38),.42);
      const string=add('wire','resonator.string.stiff',{gate,frequency:pitch,decay:3.26,brightness,
        stiffness:.56,pickup:.205,pluck:.89});
      const tip=add('nail','oscillator',{frequency:times('fifth',pitch,3.027),amplitude:.18});
      const body=add('wood','oscillator.phase',{frequency:pitch,phase:times('bite',tip,env('pluck',.002,.154,0,.052)),
        amplitude:.22,feedback:.034});
      const line=finish([string,body],env('palm',.002,.96,.095,.41,-.49));
      const cut=post('low','filter.svf',{in:line,cutoff:158},hp);
      return post('top','filter.svf',{in:cut,cutoff:6190});
    });

  // The downwards scoop answers the short, upwards bark of Talking steel.
  part('brass','Buckled brass',2,.57,0,{vault:.195,table:.36},
    ({add,pitch,env,times,plus,velocity,finish,post})=>{
      const flare=env('flare',.066,.62,.068,.107,-.35,.27);
      const curve=env('tension',.002,.35,.04,.06,-.73);
      const f=times('pitch',pitch,plus('scoop',times('bend',curve,.343),1));
      const pair=add('bell','oscillator.morph',{frequency:times('spread',f,[2.012,1.988]),shape:.6,width:.27,amplitude:.74});
      const lip=add('lip','oscillator',{frequency:times('reed',f,1.5),amplitude:times('edge',flare,.56)});
      const rasp=add('rasp','oscillator.phase',{frequency:times('octave',f,[3.993,4.007]),phase:lip,feedback:.128,amplitude:.5});
      const throat=add('bite','filter.svf',{in:[pair,rasp],
        cutoff:plus('dark',times('swell',times('push',velocity,flare),1980),257),q:1.26});
      const body=finish(throat,env('hold',.013,.65,.63,.084,-.41));
      const drive=post('fuzz','saturator',{in:body,drive:10,mix:.84,trim:-4.5});
      return post('high','filter.svf',{in:drive,cutoff:132,q:.67},hp);
    },'bass-strip');

  // Slowly bend two partials into tune. Small differences in their vibrato open the stereo image.
  part('bow','Glass breath',4,.66,0,{vault:.89,orbit:.26},
    ({add,times,plus,pitch,env,finish,post})=>{
      const breath=env('breath',.58,1.33,.25,.49,-.41,.2);
      const approach=env('fall',.003,1.47,.012,.67,-.32);
      const flutter=add('flutter','lfo',{frequency:[4.14,4.29],depth:.0033,offset:[.999,1.001]});
      const f=times('sing',pitch,[flutter,times('bend',approach,-.196)]);
      const partial=add('octave','oscillator',{frequency:times('mist',f,[2.01,1.99]),amplitude:times('haze',breath,.146)});
      const tone=add('stem','oscillator.phase',{frequency:f,phase:partial,feedback:.039,amplitude:.294});
      const whisper=add('wind','noise',{amplitude:[.42,.42]});
      const air=add('pipe','filter.svf',{in:whisper,cutoff:times('formant',f,3.01),q:3.7},bp);
      const voice=finish([tone,times('bow',air,breath)],env('swell',.37,1.7,.45,1.37,-.31,.1));
      return post('shade','filter.svf',{in:voice,cutoff:3100});
    },'air-strip');

  part('skip','Ricochet',3,.44,.28,{table:.36,orbit:.58,vault:.31},
    ({add,times,plus,pitch,hit,finish,post})=>{
      const bend=hit('plunge',.204,-.55,.0001);
      const f=times('pitch',pitch,plus('rest',times('travel',bend,5.1),1));
      const ring=add('metal','oscillator',{frequency:times('ratio',f,1.411),amplitude:times('depth',bend,.258)});
      const arc=add('wheel','oscillator.phase',{frequency:f,phase:ring,amplitude:.69,feedback:.106});
      const sound=finish(arc,hit('length',.252,-.48,.001));
      return post('dull','filter.svf',{in:sound,cutoff:4700});
    });
}
