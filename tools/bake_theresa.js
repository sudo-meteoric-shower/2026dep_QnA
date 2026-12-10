/* Local-only avatar export. Runs in Rhino against the already installed Ark-Pets
 * bundle; this tool includes neither a Spine runtime nor character assets. */
var gdx = Packages.com.badlogic.gdx;
var gl = gdx.graphics;
var lwjgl = gdx.backends.lwjgl3;
var spine = Packages.com.esotericsoftware.spine;
var FileHandle = gdx.files.FileHandle;
var Vector2 = gdx.math.Vector2;
var FloatArray = gdx.utils.FloatArray;
var model = String(arguments[0]);
var output = String(arguments[1]);
var dimension = 256;
var fps = 15;
var error = null;

var app = new JavaAdapter(gdx.ApplicationAdapter, {
  create: function () {
    var atlas, buffer, batch;
    try {
      var atlasFile = new FileHandle(model + '.atlas');
      var loader = new Packages.cn.harryh.arkpets.assets.SkeletonLoader(new FileHandle(model + '.skel'));
      atlas = new gl.g2d.TextureAtlas(atlasFile);
      var data = loader.fixed().loadSkeletonDataWith(atlas, 1.0);
      var skeleton = new spine.Skeleton(data);
      var animation = data.findAnimation('C1_Idle');
      if (!animation) throw new Error('Missing the Theresa C1_Idle clip');
      var duration = animation.getDuration();
      var count = Math.max(2, Math.ceil(duration * fps));
      if (!(count <= 180)) throw new Error('Unexpected animation length');
      function pose(time) {
        skeleton.setToSetupPose();
        animation.apply(skeleton, 0, time, true, null, 1,
          spine.Animation.MixBlend.setup, spine.Animation.MixDirection['in']);
        skeleton.updateWorldTransform();
      }
      var lower = new Vector2(), size = new Vector2(), vertices = new FloatArray();
      var left = Infinity, bottom = Infinity, right = -Infinity, top = -Infinity;
      for (var i = 0; i < count; i++) {
        pose(i * duration / count);
        skeleton.getBounds(lower, size, vertices);
        left = Math.min(left, lower.x); bottom = Math.min(bottom, lower.y);
        right = Math.max(right, lower.x + size.x); top = Math.max(top, lower.y + size.y);
      }
      var span = 1.10 * Math.max(right - left, top - bottom);
      if (!(span > 0 && span < 1000000)) throw new Error('Invalid skeleton bounds: ' + span);
      var camera = new gdx.math.Matrix4().setToOrtho2D((left + right - span) / 2, (bottom + top - span) / 2, span, span);
      buffer = new gl.glutils.FrameBuffer(gl.Pixmap.Format.RGBA8888, dimension, dimension, false);
      batch = new spine.utils.TwoColorPolygonBatch(2048);
      batch.setProjectionMatrix(camera);
      var renderer = new spine.SkeletonRenderer();
      renderer.setPremultipliedAlpha(true);
      for (var frame = 0; frame < count; frame++) {
        pose(frame * duration / count);
        buffer.begin();
        try {
          gdx.Gdx.gl.glClearColor(0, 0, 0, 0);
          gdx.Gdx.gl.glClear(gl.GL20.GL_COLOR_BUFFER_BIT);
          batch.begin();
          renderer.draw(batch, skeleton);
          batch.end();
          var pixels = gl.Pixmap.createFromFrameBuffer(0, 0, dimension, dimension);
          try {
            var name = ('000' + frame).slice(-3) + '.png';
            gl.PixmapIO.writePNG(new FileHandle(output + '/' + name), pixels, 6, true);
          } finally { pixels.dispose(); }
        } finally { buffer.end(); }
      }
      print('exported ' + count + ' frames, C1_Idle, ' + duration + 's, bounds=' + [left,bottom,right,top]);
      new FileHandle(output + '/clip.json').writeString(JSON.stringify({frames:count, duration:duration}), false, 'UTF-8');
    } catch (e) {
      error = e;
      print('export failed: ' + e);
      if (e.javaException) e.javaException.printStackTrace();
    } finally {
      if (batch) batch.dispose();
      if (buffer) buffer.dispose();
      if (atlas) atlas.dispose();
      gdx.Gdx.app.exit();
    }
  }
});

var config = new lwjgl.Lwjgl3ApplicationConfiguration();
config.setInitialVisible(false);
config.setWindowedMode(dimension, dimension);
config.setTitle('Local Theresa avatar export');
new lwjgl.Lwjgl3Application(app, config);
if (error) throw error;
