"""Generate a pinned promotion workflow from an independently reviewed staging workflow.
Run from the root of the audit branch. Output requires review before committing it.
"""
import argparse, pathlib, textwrap, re, uuid

def generate(source, candidate, digest, name):
    if candidate=="stage" and digest=="-": digest="0"*64
    if not re.fullmatch('[a-z][a-z0-9-]{1,39}',name) or not re.fullmatch('[a-f0-9]{64}',digest):
        raise ValueError('Invalid release label or SHA-256')
    stage_only=candidate=="stage"
    version=None if stage_only else str(uuid.UUID(candidate))
    header,code=source.split("<<'PYTHON'\n")
    code=textwrap.dedent(code.split('          PYTHON')[0])
    if not all(k in code for k in ('WOODELA-Storefront-Check/1.0','NoRedirect','cf-mitigated','original_deploy=live()', 'need(downloaded==mods)', 'need(a==b)', 'need(active(BASE))','deploy(BASE)','need(active(candidate))','startup_time_ms')):
        raise ValueError('Missing release guards')
    first=code.index('    meta={k:old')
    end=code.index("    stage='readback",first)
    if stage_only:
        if "    stage='publish'" not in code: raise ValueError('Unknown staging source')
        code=code[:code.index("    stage='publish'")]+"""    print('Verified inactive candidate',candidate,NEW)
main()
"""
        if 'deploy(candidate)' in code: raise ValueError('Unexpected traffic change')
    else:
        code=code[:first]+f"""    candidate='{version}'
    need(candidate!=BASE and NEW=='{digest}')
    need(cf(S+'/versions')['items'][0]['id']==candidate)
"""+code[end:]
    compile(code,'candidate','exec')
    header=re.sub(r'(?m)^name: WOODELA feed .*$', 'name: WOODELA feed '+name,header)
    header=re.sub(r'paths: \[.github/workflows/feed-.*?\.yml\]',f'paths: [.github/workflows/feed-{name}.yml]',header)
    return header+"<<'PYTHON'\n"+textwrap.indent(code,'          ')+'          PYTHON\n'

if __name__=='__main__':
    cli=argparse.ArgumentParser(description=__doc__)
    for key in ['source','candidate','sha256','label']: cli.add_argument(key)
    args=cli.parse_args()
    print(generate(pathlib.Path(args.source).read_text(),args.candidate,args.sha256,args.label),end='')
