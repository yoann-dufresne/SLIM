const spawn = require('child_process').spawn;
const fs = require('fs');
const tools = require('../toolbox');
const validation = require('../validation');

exports.name = 'DADA2';
exports.category = 'ASVs inference / OTUs clustering';
exports.multicore = true;

exports.run = function(os,config,callback){
  let token = os.token;
  let directory = '/app/data/' + token + '/';
  let fwd = config.params.inputs.fwd;
  let rev = config.params.inputs.rev;
  let by_lib = config.params.params.by_lib;
  let pool = config.params.params.pool;
  let asvs_seq = config.params.outputs.asvs_seq;
  let asvs_table = config.params.outputs.asvs_tab;
  let proc = os.cores;
  let stats = config.params.outputs.filter_stat;


  if (fwd == undefined && rev == undefined) {
    fwd = [];
    rev = [];

    let tagfilename = config.params.inputs.tags;
    tagfilename = tagfilename.substring(0, tagfilename.lastIndexOf('.'));

    for (let name in config.params.inputs) {
      if (name.startsWith(tagfilename)) {
        if (name.includes("fwd")) {
          fwd.push(config.params.inputs[name]);
        } else if (name.includes("rev")) {
          rev.push(config.params.inputs[name]);
        }
      }
    }
  } else {
    fwd = [fwd];
    rev = [rev];
  }

  fwd = fwd.join('£');
  rev = rev.join('£');

  // tags: checked copy of the tag-to-sample file
  validation.copySampleFile(directory + config.params.inputs.tags, (error, tags, remove_tags) => {
    if (error) {
      fs.appendFileSync(directory + config.log, error + '\n');
      callback(os, error);
      return;
    }

    var command = ['/app/lib/R_scripts/dada2.R',by_lib,tags,asvs_seq,asvs_table,token,proc,stats,pool,fwd,rev]
      .map((value) => value === undefined ? '' : String(value));
    console.log('R command line:' + command.join(' '));

    // No shell: each value is one argument
    var child = spawn('Rscript', command);
    child.on('error', (err) => console.log(err));

    child.stdout.on('data', function(data) {
      console.log('STDOUT:' + data);
      fs.appendFileSync(directory + config.log, data);
    });
    child.stderr.on('data', function(data) {
      console.log('STDERR:' + data);
      fs.appendFileSync(directory + config.log, data);
    });

    child.on('close', (code) => {
      remove_tags();
      if (code != 0) {
        console.log("Error code " + code + " during DADA2");
        callback(os, code);
      } else {
        callback(os, null);
      }
    });
  });

}
